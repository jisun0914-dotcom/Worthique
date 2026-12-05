/**
 * Worthique (워티크) — 사진 · 영수증 AI 자동 인식
 * ============================================================================
 * Edge Function 이름: identify-item
 *
 * 앱의 [제품등록] 탭에서 "사진 · 영수증으로 자동 인식"을 누르면
 *   1) 앱이 사진을 1024px JPEG(품질 0.8)로 줄여 base64 로 보내고,
 *   2) 이 함수가 Supabase 로그인 JWT 를 확인한 뒤
 *   3) Gemini(gemini-3.5-flash-lite)에게 '명품 제품 사진' 또는 '명품 영수증/보증서'를
 *      구조화된 JSON 으로 읽게 해서 후보 1~3개를 돌려줍니다.
 *
 * 요청 (POST, Authorization: Bearer <사용자 access token>)
 *   { imageBase64: string, mimeType: string, catalogSummary?: Array<{brand,name,spec,official_price}> }
 *
 * 응답
 *   { ok: true, kind: "product"|"receipt"|"unknown",
 *     candidates: [{ brand, name, spec, kind, official_price, purchase_price,
 *                    purchase_date, place, confidence, reason }] }
 *
 * 준비물
 *   supabase secrets set GEMINI_API_KEY=...        ← Google AI Studio 키
 *   supabase functions deploy identify-item        ← JWT 검증은 기본값(true) 그대로
 *
 * 원칙: 사진에서 읽을 수 없는 값은 만들지 않습니다. 모르면 null.
 * ============================================================================
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MODEL = "gemini-3.5-flash-lite";
const MAX_BASE64_CHARS = 8_000_000; // 약 6MB 이미지
const MAX_CATALOG_ROWS = 150;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = [
  "너는 명품 소장품 기록 앱 'Worthique(워티크)'의 사진 인식 도우미다.",
  "사용자가 찍은 사진 한 장이 주어진다. 사진은 다음 둘 중 하나다.",
  "  (1) 명품 제품 사진 — 가방, 주얼리, 시계, 액세서리 등",
  "  (2) 명품 매장 영수증 · 보증서 · 정품 인증서 · 케이스 라벨 사진",
  "",
  "규칙:",
  "- 브랜드명은 아래 [카탈로그]의 한국어 표기를 우선 사용한다. 카탈로그에 없으면 사진에 적힌 표기를 그대로 적는다.",
  "- 제품명(name)은 사진에서 읽히는 모델명을 쓴다. 추측으로 다른 모델명을 만들지 않는다.",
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
    imageBase64?: string;
    mimeType?: string;
    catalogSummary?: CatalogRow[];
  };
  try {
    body = await req.json();
  } catch (_e) {
    return json({ error: "요청 형식이 올바르지 않습니다." }, 400);
  }

  const imageBase64 = String(body.imageBase64 || "").replace(/^data:image\/[\w.+-]+;base64,/i, "").replace(/\s+/g, "");
  const mimeType = /^image\/(jpeg|jpg|png|webp)$/i.test(String(body.mimeType || "")) ? String(body.mimeType) : "image/jpeg";

  if (imageBase64.length < 200) return json({ error: "사진이 비어 있습니다." }, 400);
  if (imageBase64.length > MAX_BASE64_CHARS) {
    return json({ error: "사진이 너무 큽니다. 다시 줄여서 시도해 주세요." }, 413);
  }

  // 3) Gemini 키
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    console.error("GEMINI_API_KEY is not set");
    return json({ error: "AI 인식 서버 설정이 아직 완료되지 않았습니다." }, 500);
  }

  // 4) Gemini 호출 — 구조화된 JSON 만 받습니다.
  const userPrompt = [
    "아래 [카탈로그]를 참고해 이 사진을 읽어 줘.",
    "",
    "[카탈로그]  브랜드 | 제품명 | 스펙 | 확인된 공식 정가",
    catalogToText(body.catalogSummary),
  ].join("\n");

  let gemini: Response;
  try {
    gemini = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
        }),
      },
    );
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
    const text = (payload?.candidates?.[0]?.content?.parts || [])
      .map((p: { text?: string }) => p?.text || "")
      .join("")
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
        kind: c.kind === "receipt" ? "receipt" : "product",
        official_price: toInt(c.official_price),
        purchase_price: toInt(c.purchase_price),
        purchase_date: normDate(c.purchase_date),
        place: clip(c.place, 60),
        confidence: clamp01(c.confidence),
        reason: clip(c.reason, 140),
      };
    })
    .filter((c) => c.brand || c.name);

  const kind = parsed.kind === "receipt" || parsed.kind === "product" ? parsed.kind : "unknown";

  return json({ ok: true, kind, candidates }, 200);
});
