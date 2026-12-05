/**
 * Worthique (워티크) — 사진 · 영수증 AI 자동 인식 + 실시간 정가 검색
 * ============================================================================
 * Edge Function 이름: identify-item
 *
 * 앱의 [제품등록] 탭에서 "사진 · 영수증으로 자동 인식"을 누르면
 *   1) 앱이 사진을 1024px JPEG(품질 0.8)로 줄여 base64 로 보내고,
 *   2) 이 함수가 Supabase 로그인 JWT 를 확인한 뒤
 *   3) Gemini(gemini-3.5-flash-lite)에게 '명품 제품 사진' 또는 '명품 영수증/보증서'를
 *      구조화된 JSON 으로 읽게 해서 후보 1~3개를 돌려줍니다.
 *   4) 카탈로그(134종)에 없는 제품은 두 단계로 한국 정가를 찾아 searched_price 로 함께 돌려줍니다.
 *      ⑴ 구글 검색 그라운딩(google_search, gemini-3.1-flash-lite)으로 검색 결과의 가격 표기를 수집
 *      ⑵ 수집한 목록 안에서만 정가를 고름 (도구 없이) — 기억으로 지어낸 값을 막습니다.
 *      (추정가이므로 price_source_note 로 "공식몰 확인 필요"를 항상 같이 보냅니다.)
 *
 * 요청 (POST, Authorization: Bearer <사용자 access token>)
 *   사진 인식   { imageBase64: string, mimeType: string,
 *                 catalogSummary?: Array<{brand,name,spec,official_price}> }
 *   정가만 검색 { mode: "price", brand: string, name: string, spec?: string }
 *
 * 응답 (사진 인식)
 *   { ok: true, kind: "product"|"receipt"|"unknown",
 *     candidates: [{ brand, name, spec, category, kind,
 *                    official_price, price_source: "catalog"|"photo"|"none",
 *                    searched_price, price_source_note, price_checked,
 *                    purchase_price, purchase_date, place, confidence, reason }],
 *     price_search: { attempted: number, note: string } }
 *
 * 응답 (정가만 검색)
 *   { ok: true, found: true, price: 1890000, estimated: true, basis: "fixed",
 *     note: "구글 검색 추정가 · 공식몰 확인 필요", place_note: "루이비통 한국 공식 온라인 스토어" }
 *   '부터' 최저가만 있을 때 — found: true, price: 6290000, estimated: true, basis: "from",
 *     note: "공식몰 최저가(~부터) 기준 추정가 · 옵션별 가격 확인 필요",
 *     place_note: "다미아니 공식몰 벨에포크 M 6,290,000원부터 · 옵션별 가격 확인 필요"
 *   못 찾았을 때 — found: false, price: null, basis: "none",
 *     place_note: "에르메스 공식몰 가격 비공개 품목",
 *     reason: "에르메스 공식몰 가격 비공개 품목 — 공식 홈페이지에서 직접 확인해 주세요."
 *
 * 정가 검색 범위 (2026-12-06)
 *   브랜드 공식 한국 온라인 스토어 → 백화점 공식 온라인몰(신세계V·SSG·롯데온·현대H몰·갤러리아·W컨셉)
 *   상품 페이지의 정가만 씁니다. 중고·리셀·면세·해외 가격과 기사 속 숫자는 쓰지 않습니다.
 *   단품 정가가 없고 '₩6,290,000부터'처럼 최저 구성 기준('부터') 가격만 표기된 공식몰·백화점 페이지는
 *   그 최저가를 searched_price 로 쓰되 basis:"from" 과 이유(note/place_note)를 반드시 함께 남깁니다.
 *   → 다이아·골드·사이즈 옵션에 따라 실제 가격이 달라질 수 있어 '추정가'로만 씁니다.
 *   공개된 가격이 아예 없으면(예: 에르메스 버킨) 0 과 이유(NOTE → place_note → reason)를 돌려줍니다.
 *   검색 자체가 실행되지 않았으면 지어내지 않고 "정가 검색을 실행하지 못했어요"로 돌려줍니다.
 *   예: 다미아니 벨에포크 M(공식몰 "6,290,000원부터" → 최저가 추정가), 에르메스 버킨(가격 비공개 품목)
 *
 * 준비물
 *   supabase secrets set GEMINI_API_KEY=...        ← Google AI Studio 키 (결제 연결)
 *   supabase functions deploy identify-item        ← JWT 검증은 기본값(true) 그대로
 *
 * 원칙: 확인되지 않은 값은 만들지 않습니다. 모르면 null / 0.
 * ============================================================================
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MODEL = "gemini-3.5-flash-lite";
const MAX_BASE64_CHARS = 8_000_000; // 약 6MB 이미지
const MAX_CATALOG_ROWS = 150;
const MAX_PRICE_SEARCH_CANDIDATES = 2; // 사진 한 장당 검색 호출은 최대 2건
const PRICE_SEARCH_NOTE = "구글 검색 추정가 · 공식몰 확인 필요";
const PRICE_FROM_NOTE = "공식몰 최저가(~부터) 기준 추정가 · 옵션별 가격 확인 필요";
const PRICE_UNPUBLISHED_REASON = "공식몰에 가격을 공개하지 않는 품목이거나 모델명이 달라 검색되지 않았어요. 공식 홈페이지에서 직접 확인해 주세요.";
const PRICE_CHECK_GUIDE = "공식 홈페이지에서 직접 확인해 주세요.";
const IDENTIFY_TIMEOUT_MS = 25_000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 같은 모델은 6시간 동안 다시 검색하지 않습니다

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = [
  "너는 명품 소장품 기록 앱 'Worthique(워티크)'의 사진 인식 도우미다.",
  "사용자가 찍은 사진 한 장이 주어진다. 사진은 다음 둘 중 하나다.",
  "  (1) 명품 제품 사진 — 가방, 주얼리, 시계, 지갑, 액세서리 등",
  "  (2) 명품 매장 영수증 · 보증서 · 정품 인증서 · 케이스 라벨 사진",
  "",
  "규칙:",
  "- 브랜드명은 아래 [카탈로그]의 한국어 표기를 우선 사용한다. 카탈로그에 없으면 사진에 적힌 표기를 그대로 적는다.",
  "- 제품명(name)은 사진에서 읽히는 모델명을 쓴다. 추측으로 다른 모델명을 만들지 않는다.",
  "- category 는 가방 · 주얼리 · 시계 · 지갑 · 기타 중 하나. 확실하지 않으면 null.",
  "- 사진에서 확인할 수 없는 값은 절대 만들어내지 않는다. 모르면 null 또는 빈 문자열.",
  "- official_price 는 제품 사진에서 확인된 정가, 또는 카탈로그의 official_price(확인된 2026년 공식 정가)를 쓴다. 제품이 카탈로그 항목과 확실히 일치할 때만 카탈로그 가격을 쓰고, 아니면 null.",
  "- 영수증이면 purchase_price(세금·할인 포함 최종 결제 금액), purchase_date(YYYY-MM-DD), place(매장명)를 읽는다. 통화가 원(KRW)이 아니면 purchase_price 는 null.",
  "- 후보는 최대 3개. 가장 확실한 것부터 정렬한다. confidence 는 0~1 사이 실수.",
  "- reason 은 한국어 한 줄로, 사진에서 무엇을 보고 그렇게 판단했는지 적는다.",
  "  예: \"영수증 품명 'LOVE BRACELET'과 결제 금액 12,700,000원이 카탈로그와 일치\"",
  "- 사진이 명품과 무관하면 candidates 를 빈 배열로 돌려준다.",
].join("\n");

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    kind: { type: "STRING", enum: ["product", "receipt", "unknown"] },
    candidates: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          brand: { type: "STRING" },
          name: { type: "STRING" },
          spec: { type: "STRING" },
          category: { type: "STRING", nullable: true },
          kind: { type: "STRING", enum: ["product", "receipt"] },
          official_price: { type: "INTEGER", nullable: true },
          purchase_price: { type: "INTEGER", nullable: true },
          purchase_date: { type: "STRING", nullable: true },
          place: { type: "STRING", nullable: true },
          confidence: { type: "NUMBER" },
          reason: { type: "STRING" },
        },
        required: ["brand", "name", "confidence", "reason"],
      },
    },
  },
  required: ["kind", "candidates"],
};

type CatalogRow = { brand?: string; name?: string; spec?: string; official_price?: number };

type PriceBasis = "fixed" | "from" | "none";
type PriceHit = { price: number | null; note: string; placeNote: string; searched: boolean; basis: PriceBasis };

/* ------------------------------------------------------------------ 유틸 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function clip(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function toInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const digits = String(value).replace(/[^\d]/g, "");
  if (!digits) return null;
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) && n >= 0 && n < 1_000_000_000 ? n : null;
}

/** 상품 가격으로 인정할 범위 (10,000원 ~ 10억원) */
function asPrice(value: number | null): number | null {
  if (value === null) return null;
  return value >= 10_000 ? value : null;
}

function normDate(value: unknown): string | null {
  const m = String(value ?? "").match(/(\d{4})\D{0,3}(\d{1,2})\D{0,3}(\d{1,2})/);
  if (!m) return null;
  const mm = m[2].padStart(2, "0");
  const dd = m[3].padStart(2, "0");
  const month = Number(mm);
  const day = Number(dd);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${m[1]}-${mm}-${dd}`;
}

function clamp01(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function normText(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function todayKst(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function catalogToText(rows: CatalogRow[] | undefined): string {
  if (!Array.isArray(rows) || !rows.length) return "(카탈로그 없음)";
  return rows
    .slice(0, MAX_CATALOG_ROWS)
    .map((row) => {
      const price = Number(row.official_price);
      return `${clip(row.brand, 30)} | ${clip(row.name, 60)} | ${clip(row.spec, 60)} | ${
        Number.isFinite(price) && price > 0 ? `${price}원` : "정가 미확인"
      }`;
    })
    .join("\n");
}

/** 카탈로그(확인된 정가)에서 같은 제품을 찾습니다. 스펙까지 비슷한 항목을 고릅니다. */
function findCatalogRow(rows: CatalogRow[] | undefined, brand: string, name: string, spec: string): CatalogRow | null {
  if (!Array.isArray(rows) || !rows.length) return null;
  const nb = normText(brand);
  const nn = normText(name);
  if (!nn) return null;

  const specTokens = normText(spec).length >= 1
    ? String(spec).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2)
    : [];

  let best: { row: CatalogRow; score: number } | null = null;
  for (const row of rows) {
    const rb = normText(row.brand);
    const brandOk = !nb || !rb || rb === nb || rb.includes(nb) || nb.includes(rb);
    if (!brandOk) continue;

    const rn = normText(row.name);
    if (!rn) continue;
    let score = 0;
    if (rn === nn) score += 6;
    else if (rn.includes(nn) || nn.includes(rn)) score += 4;
    else continue;

    if (specTokens.length) {
      const rspec = String(row.spec || "").toLowerCase();
      const overlap = specTokens.filter((t) => rspec.includes(t)).length;
      score += overlap * 2;
      // 스몰/미디엄/클래식처럼 모델을 가르는 말이 다르면 감점합니다.
      for (const word of ["미니", "스몰", "미디엄", "클래식", "라지", "점보"]) {
        const inSpec = spec.toLowerCase().includes(word);
        const inRow = rspec.includes(word);
        if (inSpec !== inRow) score -= 1;
      }
    }
    if (rb === nb) score += 1;

    const price = Number(row.official_price);
    if (!Number.isFinite(price) || price <= 0) continue;

    if (!best || score > best.score) best = { row, score };
  }
  return best ? best.row : null;
}

/* --------------------------------------------------- 구글 검색 정가 조사 */

// 같은 모델을 하루에 여러 번 검색하지 않도록 짧게 기억합니다. (인스턴스 메모리, 재시작하면 사라짐)
const priceCache = new Map<string, { hit: PriceHit; at: number; ttl: number }>();

function cacheKey(brand: string, name: string, spec: string): string {
  return `${normText(brand)}|${normText(name)}|${normText(spec)}`;
}

function readCache(key: string): PriceHit | null {
  const found = priceCache.get(key);
  if (!found) return null;
  if (Date.now() - found.at > (found.ttl || CACHE_TTL_MS)) {
    priceCache.delete(key);
    return null;
  }
  return found.hit;
}

function writeCache(key: string, hit: PriceHit, ttl = CACHE_TTL_MS): void {
  if (priceCache.size > 300) priceCache.clear();
  priceCache.set(key, { hit, at: Date.now(), ttl });
}

/** 가격 표기가 '부터' 최저가인지(공식몰·백화점이 최저 구성 가격만 표기한 경우) 판단합니다. */
function parsePriceBasis(source: string, placeNote: string): PriceBasis {
  const m = String(source || "").match(/(?:KIND|BASIS)\s*[:：]\s*(fixed|from|none|from_min|고정|부터|없음)/i);
  const token = m ? m[1].toLowerCase() : "";
  if (token === "from" || token === "from_min" || token === "부터") return "from";
  if (token === "none" || token === "없음") return "none";
  if (token) return "fixed";
  // KIND 줄이 없으면 NOTE 의 '부터' 표기로 판단합니다.
  return /부터/.test(placeNote) ? "from" : "fixed";
}

/** 검색 답변에서 가격·근거·가격 종류를 읽습니다. (PRICE:/KIND:/NOTE: 형식 또는 JSON) */
function parsePriceAnswer(text: string): { price: number | null; placeNote: string; basis: PriceBasis } {
  const clean = String(text || "").replace(/\*\*/g, "").replace(/\r/g, "").trim();
  let price: number | null = null;
  let placeNote = "";
  let basisHint = "";

  const line = clean.match(/PRICE\s*[:：]\s*([0-9][0-9,.\s]*)/i);
  if (line) price = toInt(line[1]);

  if (price === null) {
    const jsonLike = clean.match(/\{[\s\S]*\}/);
    if (jsonLike) {
      try {
        const obj = JSON.parse(jsonLike[0]) as Record<string, unknown>;
        price = toInt(obj.price ?? obj.official_price ?? obj.krw ?? null);
        placeNote = clip(obj.note ?? obj.source ?? "", 100);
        basisHint = clip(obj.basis ?? obj.kind ?? "", 20);
        if (obj.from === true) basisHint = "from";
      } catch (_e) {
        // 무시하고 아래 숫자 추출로 넘어갑니다.
      }
    }
  }

  if (price === null) {
    const won = clean.match(/([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{5,})\s*(?:원|KRW)/i);
    if (won) price = toInt(won[1]);
  }

  if (price === null) {
    // 숫자만 답한 경우 (예: "12,700,000")
    const bare = clean.match(/(?:^|\s)([0-9]{2,3}(?:,[0-9]{3})+)(?:\s|$)/);
    if (bare) price = toInt(bare[1]);
  }

  if (!placeNote) {
    const noteLine = clean.match(/NOTE\s*[:：]\s*(.+)/i);
    placeNote = clip(noteLine ? noteLine[1] : "", 100);
  }

  const valid = asPrice(price);
  if (!valid) {
    // "확인 불가"일 때 모델이 남긴 한 줄을 안내 문구로 씁니다.
    return {
      price: null,
      placeNote: placeNote || clip(clean.split("\n").filter(Boolean).slice(-1)[0] || "", 100),
      basis: "none",
    };
  }
  return { price: valid, placeNote, basis: parsePriceBasis(basisHint || clean, placeNote) };
}

/** 가격을 못 찾았을 때 사용자에게 보여 줄 이유 한 줄. 모델이 남긴 NOTE 가 있으면 그것을 앞세웁니다. */
function failReason(placeNote: string): string {
  const note = clip(placeNote, 100);
  if (!note) return PRICE_UNPUBLISHED_REASON;
  // 이미 안내 문구가 붙어 있으면 중복해서 붙이지 않습니다.
  if (/직접 확인|확인해 주세요/.test(note)) return note;
  return `${note} — ${PRICE_CHECK_GUIDE}`;
}

/** 구글 검색으로 후보 페이지의 가격 표기를 모으고, 그 안에서만 정가를 고릅니다.
 *
 *   1단계 — 검색 그라운딩(google_search): 실제 검색을 시키고, 검색 결과 페이지에 적힌 가격 표기를
 *           사이트 이름과 함께 "그대로" 옮겨 적게 합니다. (판단은 시키지 않습니다.)
 *   2단계 — 수집한 목록만 보고 고르기(도구 없음, temperature 0): 목록에 없는 숫자는 쓰지 못하게 해서
 *           모델이 기억으로 지어낸 값을 막습니다.
 *
 *   검색이 실제로 실행되지 않았으면(groundingMetadata 없음) 한 번 더 강하게 요청하고,
 *   그래도 안 되면 지어낸 값을 쓰지 않고 "검색을 실행하지 못했다"고 돌려줍니다.
 *   실패해도 예외를 던지지 않습니다. */
const PRICE_MODEL = "gemini-3.1-flash-lite"; // google_search 그라운딩이 실제로 동작하는 모델
const PRICE_GATHER_TIMEOUT_MS = 22_000;
const PRICE_PICK_TIMEOUT_MS = 10_000;
const PRICE_NO_SEARCH_NOTE = "정가 검색을 실행하지 못했어요. 잠시 뒤 다시 시도하거나 공식 홈페이지에서 직접 확인해 주세요.";
const CACHE_MISS_TTL_MS = 10 * 60 * 1000; // 못 찾은 결과는 짧게만 기억합니다

type PriceInput = { brand: string; name: string; spec: string; category: string };

function priceGatherPrompt(query: string): string {
  return [
    `구글 검색으로 "${query}"를 검색해서, 나온 페이지의 제목·사이트·가격 표기를 그대로 최대 8개 나열해라.`,
    "판단하지 말고 보이는 대로만 적어라. 중고·리셀·해외 가격이면 (중고) 또는 (해외)라고 적어라.",
    "가격이 '부터 시작'·'부터'로 적힌 최저가이면 그 문구까지 그대로 남겨 적어라.",
    "브랜드 공식 사이트(공식 온라인몰)와 백화점 공식 온라인몰 페이지는 빠뜨리지 말고 적어라.",
  ].join("\n");
}

function pricePickPrompt(input: PriceInput, evidence: string, sourceLabel = "구글 검색 결과"): string {
  return [
    `아래는 ${sourceLabel}에서 그대로 옮긴 목록이다. 이 목록에 적힌 것만 근거로,`,
    `'${input.brand} ${input.name}${input.spec ? " " + input.spec : ""}'의 한국 정가(원화)를 하나 고른다.`,
    "목록에 없는 숫자는 절대 쓰지 않는다.",
    "",
    "[검색 결과]",
    evidence,
    "",
    "고르는 순서:",
    "1) 브랜드 공식 한국 온라인몰의 이 제품 상품 페이지 정가 → KIND: fixed",
    "2) 백화점 공식 온라인몰(신세계V·SSG·롯데온·현대H몰·갤러리아·W컨셉)의 이 제품 상품 페이지 정가 → KIND: fixed",
    "3) 1)·2)에 단품 정가가 없고 이 제품(또는 이 제품이 속한 컬렉션)의 공식몰·백화점 페이지에",
    "   '₩6,290,000부터'처럼 최저 구성 기준 가격만 적혀 있으면 그 '부터' 최저가를 쓴다 → KIND: from",
    "   (다이아·골드·사이즈 옵션에 따라 실제 가격이 다를 수 있는 값이므로 추정가로만 쓴다. NOTE 에 '부터' 표기임을 적는다.)",
    "   ('부터' 가격이 여러 개면 이 제품과 같은 종류(네크리스·반지·브레이슬릿 등)의 '부터' 가격 중 가장 낮은 것을 쓴다 — 최저가 기준이다.)",
    "여러 모델이 섞인 컬렉션 페이지의 옵션 없는 단일 가격은 이 제품의 정가로 쓰지 않는다. (KIND: fixed 로 쓰지 않는다.)",
    "쓰지 않는다:",
    "- (중고)·(해외) 표시가 붙은 것, 중고·리셀·구제·병행수입 사이트(트렌비·필웨이·KREAM·구구스·페이브릴·머스트잇 등), 엔·달러 가격",
    "- 기사에 나온 숫자(원가·중고 시세·개인 구매가, 기사 속 '부터' 가격 포함), YouTube·블로그·커뮤니티",
    "- 다른 모델·다른 사이즈 가격",
    "위 1)·2)·3) 의 가격이 목록에 없으면 PRICE: 0, KIND: none 으로 쓰고 NOTE 에 왜 확인할 수 없는지 짧게 적는다.",
    "(예: \"공식몰·백화점 온라인몰에 공개된 정가 없음\", \"에르메스 공식몰 가격 비공개 품목\")",
    "",
    "답은 세 줄만.",
    "PRICE: <원 단위 정수, 없으면 0>",
    "KIND: fixed | from | none   (from = 공식몰·백화점의 '~부터' 최저가 표기, none = 가격 없음)",
    "NOTE: <사이트·상품명(품번)> 또는 <못 찾은 이유 한 줄> — KIND: from 이면 '...부터' 표기를 그대로 남긴다.",
  ].join("\n");
}

async function gatherPriceEvidence(
  apiKey: string,
  query: string,
): Promise<{ text: string; searched: boolean }> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${PRICE_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(PRICE_GATHER_TIMEOUT_MS),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: priceGatherPrompt(query) }] }],
          tools: [{ google_search: {} }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 700 },
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("price gather gemini error", res.status, detail.slice(0, 200));
      return { text: "", searched: false };
    }
    const payload = await res.json();
    const cand = payload?.candidates?.[0] || {};
    const text = (cand?.content?.parts || []).map((p: { text?: string }) => p?.text || "").join("").trim();
    const queries = cand?.groundingMetadata?.webSearchQueries || [];
    return { text, searched: Array.isArray(queries) && queries.length > 0 };
  } catch (e) {
    console.error("price gather failed", e);
    return { text: "", searched: false };
  }
}

/** '부터' 최저가일 때 화면에 이유가 남도록, 출처 문구에 '부터'와 '옵션별 확인'을 반드시 붙입니다. */
function fromPlaceNote(source: string): string {
  let s = clip(source, 80);
  const head = /부터/.test(s) ? s : `${s ? s + " " : ""}공식몰 '부터' 최저가`;
  const text = /옵션별/.test(head) ? head : `${head} · 옵션별 가격 확인 필요`;
  // 모델이 남긴 괄호가 짝이 안 맞으면 닫아 줍니다. (화면에 그대로 보이므로)
  const open = (text.match(/\(/g) || []).length;
  const close = (text.match(/\)/g) || []).length;
  return `${text}${open > close ? ")".repeat(open - close) : ""}`;
}

async function pickPriceFromEvidence(
  apiKey: string,
  input: PriceInput,
  evidence: string,
  sourceLabel = "구글 검색 결과",
): Promise<{ price: number | null; placeNote: string; basis: PriceBasis }> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${PRICE_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(PRICE_PICK_TIMEOUT_MS),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: pricePickPrompt(input, evidence, sourceLabel) }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 200 },
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("price pick gemini error", res.status, detail.slice(0, 200));
      return { price: null, placeNote: "", basis: "none" };
    }
    const payload = await res.json();
    const cand = payload?.candidates?.[0] || {};
    const text = (cand?.content?.parts || []).map((p: { text?: string }) => p?.text || "").join("");
    return parsePriceAnswer(text);
  } catch (e) {
    console.error("price pick failed", e);
    return { price: null, placeNote: "", basis: "none" };
  }
}

/** 한국 공식 정가를 찾습니다. (검색 → 근거 목록 → 정가 선택) */
async function searchPrice(apiKey: string, input: PriceInput): Promise<PriceHit> {
  const brand = clip(input.brand, 40);
  const name = clip(input.name, 80);
  const spec = clip(input.spec, 80);
  const args: PriceInput = { brand, name, spec, category: clip(input.category, 20) };

  const empty: PriceHit = { price: null, note: PRICE_SEARCH_NOTE, placeNote: "", searched: false, basis: "none" };
  if (!brand || !name) return empty;

  const key = cacheKey(brand, name, spec);
  const cached = readCache(key);
  if (cached) return cached;

  // 1단계 — 실제 검색이 실행된 결과만 모음니다. (검색이 안 되면 그 답은 버립니다)
  const queries = [
    `${brand} ${name} ${spec} 가격`.replace(/\s+/g, " ").trim(),
    `${brand} ${name} ${spec} 공식 온라인몰 정가`.replace(/\s+/g, " ").trim(),
    `${brand} ${name} ${spec} 신세계백화점 롯데백화점 현대백화점 정가`.replace(/\s+/g, " ").trim(),
  ];
  const evidence: string[] = [];
  let attempts = 0;

  // 같은 검색어라도 회차마다 결과가 달라서(공식몰 페이지가 잡힐 때가 있고 아닐 때가 있음),
  // 정가를 못 고르면 한 라운드 더 검색합니다.
  async function gatherRound(budget: number, targetBlocks: number, queryList: string[]): Promise<void> {
    for (const query of queryList) {
      if (evidence.length >= targetBlocks) break;
      for (let i = 0; i < 2 && attempts < budget; i++) {
        attempts++;
        const got = await gatherPriceEvidence(apiKey, query);
        if (!got.searched) continue; // 검색이 실행되지 않은 답은 버립니다.
        if (got.text.length >= 10 && !evidence.includes(got.text)) evidence.push(got.text);
        break;
      }
    }
  }

  await gatherRound(5, 3, queries);
  if (!evidence.length) {
    console.error("price search not executed", { brand, name, attempts });
    return { price: null, note: PRICE_SEARCH_NOTE, placeNote: PRICE_NO_SEARCH_NOTE, searched: false, basis: "none" };
  }

  // 2단계 — 검색으로 모은 목록 안에서만 정가를 고릅니다.
  let picked = await pickPriceFromEvidence(apiKey, args, evidence.join("\n"));
  if (!picked.price && attempts < 8) {
    const before = evidence.length;
    await gatherRound(8, 6, queries.slice(0, 2));
    if (evidence.length > before) {
      console.log("price search retry", { brand, name, added: evidence.length - before });
      picked = await pickPriceFromEvidence(apiKey, args, evidence.join("\n"));
    }
  }

  // '부터' 최저가는 추정가로 받아오되, 왜 추정가인지(note/place_note)를 반드시 함께 남깁니다.
  const fromMin = picked.basis === "from" && !!picked.price;
  const hit: PriceHit = {
    price: picked.price,
    note: fromMin ? PRICE_FROM_NOTE : PRICE_SEARCH_NOTE,
    placeNote: fromMin ? fromPlaceNote(picked.placeNote) : picked.placeNote,
    searched: true,
    basis: picked.price ? (fromMin ? "from" : "fixed") : "none",
  };
  console.log("price search", { brand, name, price: hit.price, basis: hit.basis, evidence: evidence.length });
  writeCache(key, hit, hit.price ? CACHE_TTL_MS : CACHE_MISS_TTL_MS);
  return hit;
}

/* --------------------------------------------------------------- Gemini */

async function callGemini(apiKey: string, body: unknown, timeoutMs: number): Promise<Response> {
  return await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(body),
    },
  );
}

function readGeminiText(payload: unknown): string {
  const cand = (payload as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    ?.candidates?.[0];
  return (cand?.content?.parts || []).map((p) => p?.text || "").join("");
}

/* ------------------------------------------------------------- 핸들러 */

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST 요청만 받습니다." }, 405);

  // 1) 로그인 확인 — Supabase Edge Function 의 기본 JWT 검증 위에 한 번 더 확인합니다.
  const authHeader = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authHeader)) {
    return json({ error: "로그인이 필요합니다." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!supabaseUrl || !anonKey) {
    return json({ error: "Supabase 환경 변수를 읽지 못했습니다." }, 500);
  }

  try {
    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user) {
      return json({ error: "로그인 세션이 유효하지 않습니다. 다시 로그인해 주세요." }, 401);
    }
  } catch (_e) {
    return json({ error: "로그인 확인 중 문제가 생겼습니다." }, 401);
  }

  // 2) 요청 본문
  let body: {
    mode?: string;
    imageBase64?: string;
    mimeType?: string;
    catalogSummary?: CatalogRow[];
    brand?: string;
    name?: string;
    spec?: string;
    category?: string;
  };
  try {
    body = await req.json();
  } catch (_e) {
    return json({ error: "요청 형식이 올바르지 않습니다." }, 400);
  }

  // 3) Gemini 키
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    console.error("GEMINI_API_KEY is not set");
    return json({ error: "AI 인식 서버 설정이 아직 완료되지 않았습니다." }, 500);
  }

  /* ------------------------------------------------- 정가만 검색 (사진 없음) */
  if (body.mode === "price") {
    const brand = clip(body.brand, 40);
    const name = clip(body.name, 80);
    if (!brand || !name) return json({ error: "브랜드와 제품명을 먼저 입력해 주세요." }, 400);

    const hit = await searchPrice(apiKey, {
      brand,
      name,
      spec: clip(body.spec, 80),
      category: clip(body.category, 20),
    });

    return json({
      ok: true,
      found: !!hit.price,
      price: hit.price,
      estimated: true,
      basis: hit.basis,
      note: hit.note,
      place_note: hit.placeNote,
      searched: hit.searched,
      checked: todayKst(),
      reason: hit.price ? "" : failReason(hit.placeNote),
    });
  }

  /* ------------------------------------------------------- 사진 · 영수증 인식 */
  const imageBase64 = String(body.imageBase64 || "").replace(/^data:image\/[\w.+-]+;base64,/i, "").replace(/\s+/g, "");
  const mimeType = /^image\/(jpeg|jpg|png|webp)$/i.test(String(body.mimeType || "")) ? String(body.mimeType) : "image/jpeg";

  if (imageBase64.length < 200) return json({ error: "사진이 비어 있습니다." }, 400);
  if (imageBase64.length > MAX_BASE64_CHARS) {
    return json({ error: "사진이 너무 큽니다. 다시 줄여서 시도해 주세요." }, 413);
  }

  const userPrompt = [
    "아래 [카탈로그]를 참고해 이 사진을 읽어 줘.",
    "",
    "[카탈로그]  브랜드 | 제품명 | 스펙 | 확인된 공식 정가",
    catalogToText(body.catalogSummary),
  ].join("\n");

  let gemini: Response;
  try {
    gemini = await callGemini(apiKey, {
      system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [
        {
          role: "user",
          parts: [
            { text: userPrompt },
            { inline_data: { mime_type: mimeType, data: imageBase64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 2048,
        response_mime_type: "application/json",
        response_schema: RESPONSE_SCHEMA,
      },
    }, IDENTIFY_TIMEOUT_MS);
  } catch (e) {
    console.error("Gemini fetch failed", e);
    return json({ error: "AI 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요." }, 502);
  }

  if (gemini.status === 429) {
    return json({ error: "AI 인식 요청이 잠시 몰렸어요. 1분 뒤 다시 시도해 주세요." }, 429);
  }
  if (!gemini.ok) {
    const detail = await gemini.text().catch(() => "");
    console.error("Gemini error", gemini.status, detail.slice(0, 500));
    return json({ error: "AI가 사진을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요." }, 502);
  }

  // 5) 응답 파싱 · 정리
  let parsed: { kind?: string; candidates?: unknown[] } = {};
  try {
    const payload = await gemini.json();
    const text = readGeminiText(payload)
      .replace(/^```(?:json)?/i, "")
      .replace(/```$/i, "")
      .trim();
    parsed = JSON.parse(text || "{}");
  } catch (e) {
    console.error("Gemini response parse failed", e);
    parsed = { kind: "unknown", candidates: [] };
  }

  const rawList = Array.isArray(parsed.candidates) ? parsed.candidates : [];
  const candidates = rawList
    .slice(0, 3)
    .map((raw) => {
      const c = (raw || {}) as Record<string, unknown>;
      return {
        brand: clip(c.brand, 40),
        name: clip(c.name, 80),
        spec: clip(c.spec, 80),
        category: clip(c.category, 20),
        kind: c.kind === "receipt" ? "receipt" : "product",
        official_price: toInt(c.official_price),
        purchase_price: toInt(c.purchase_price),
        purchase_date: normDate(c.purchase_date),
        place: clip(c.place, 60),
        confidence: clamp01(c.confidence),
        reason: clip(c.reason, 140),
        // 아래 값은 6)단계에서 채웁니다.
        price_source: "none" as "catalog" | "photo" | "none",
        searched_price: null as number | null,
        price_source_note: "",
        price_place_note: "",
        price_basis: "" as "" | "fixed" | "from",
        price_reason: "",
        price_checked: todayKst(),
      };
    })
    .filter((c) => c.brand || c.name);

  // 6) 가격 출처 정리
  //    · 카탈로그(134종, 확인된 공식 정가)에 있으면 그 가격을 그대로 씁니다.
  //    · 사진에서 정가를 읽었으면 그 값을 씁니다.
  //    · 둘 다 없으면 구글 검색으로 추정가를 찾습니다. (최대 2건, 동시에)
  const catalogRows = Array.isArray(body.catalogSummary) ? body.catalogSummary : [];
  const needSearch: typeof candidates = [];

  for (const c of candidates) {
    const row = findCatalogRow(catalogRows, c.brand, c.name, c.spec);
    const rowPrice = row ? Number(row.official_price) : 0;
    if (row && Number.isFinite(rowPrice) && rowPrice > 0) {
      c.official_price = rowPrice;
      c.price_source = "catalog";
      continue;
    }
    if (c.official_price && c.official_price > 0) {
      c.price_source = "photo";
      continue;
    }
    needSearch.push(c);
  }

  let attempted = 0;
  if (needSearch.length) {
    const targets = needSearch.slice(0, MAX_PRICE_SEARCH_CANDIDATES);
    attempted = targets.length;
    await Promise.all(
      targets.map(async (c) => {
        if (!c.brand || !c.name) return;
        const hit = await searchPrice(apiKey, {
          brand: c.brand,
          name: c.name,
          spec: c.spec,
          category: c.category,
        });
        if (hit.price) {
          c.searched_price = hit.price;
          c.price_source_note = hit.note;
          c.price_place_note = hit.placeNote;
          c.price_basis = hit.basis === "from" ? "from" : "fixed";
        } else {
          c.price_place_note = hit.placeNote;
          c.price_reason = failReason(hit.placeNote);
        }
      }),
    );
  }

  const kind = parsed.kind === "receipt" || parsed.kind === "product" ? parsed.kind : "unknown";

  return json({
    ok: true,
    kind,
    candidates,
    price_search: {
      attempted,
      note: PRICE_SEARCH_NOTE,
      searched: candidates.filter((c) => c.searched_price).length,
    },
  }, 200);
});
