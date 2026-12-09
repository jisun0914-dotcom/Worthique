/**
 * Worthique (워티크) — AI 실물 사진 누끼 (cutout-item)
 * ============================================================================
 * Edge Function 이름: cutout-item
 *
 * [나의 보석함] 의 실크 화보에 올릴 제품 사진을, AI로 **제품만 남긴 크로마키 초록(#00FF00)
 * 배경 컷**으로 다시 그려 주는 함수입니다.
 *
 * 지선님의 실제 보석함 사진은 마룻바닥·손·주변 물건이 함께 찍힌 실물 사진이라
 * 브라우저의 단순 흰 배경 누끼(<canvas>)로는 배경이 지워지지 않았습니다.
 * 그래서 사진을 AI(제미나이 이미지 모델)에 보내
 *   · 손·팔·바닥·배경·상자·영수증·다른 물건을 모두 지우고
 *   · 제품(가방/반지/팔찌/목걸이/시계)의 형태·소재·금속색·비율은 사진 그대로 살려
 *   · 완전히 균일한 순수 크로마키 초록(#00FF00) 가운데에 정갈하게 놓인 컷
 * 으로 변환해 돌려줍니다. 앱은 이 초록 배경을 <canvas>로 투명하게 만들어
 * 샴페인 실크 위에 얹습니다.
 *
 * 왜 흰 배경이 아니라 크로마키 초록인가 (2026-12-09)
 *   크림색 샤넬 캔버스 토트처럼 흰·크림색 제품은 순백 배경과 색 거리가 가까워
 *   앱의 배경 제거가 가장자리를 깎아 냈습니다(톨러런스 안에 제품 색이 걸림).
 *   초록은 어떤 제품 색과도 거리가 멀어, 앱이 배경만 정확히 지우고 제품 테두리는
 *   그대로 남길 수 있습니다. 앱은 배경색을 테두리에서 자동 감지하므로
 *   혹시 흰 배경이 돌아와도 예전 사진과 똑같이 처리합니다.
 *
 * 요청 (POST, Authorization: Bearer <사용자 access token>)
 *   {
 *     "image":  "data:image/jpeg;base64,..." | "<순수 base64>" | "https://...",
 *     "mimeType": "image/jpeg",          ← 생략 가능 (data URL 이면 그 값을 씁니다)
 *     "brand":  "까르띠에",               ← 생략 가능
 *     "name":   "저스트앵끌루 링",         ← 생략 가능
 *     "aspect": "1:1"                     ← 생략 가능 (1:1 · 3:4 · 4:3 · 9:16 · 16:9)
 *   }
 *   · 브랜드·이름은 모델에게 "이 제품"을 정확히 알려 주는 힌트입니다. 없어도 됩니다.
 *   · aspect 는 원본 사진의 세로/가로 비율에 맞춰 앱이 골라 보냅니다(기본 1:1).
 *
 * 응답
 *   { ok: true, image: "data:image/png;base64,...", mimeType: "image/png",
 *     model: "gemini-3.1-flash-image", aspect: "1:1", ms: 7421 }
 *   실패 — { ok: false, error: "사용자에게 보여 줄 한국어 한 줄", code: "..." } (HTTP 4xx/5xx)
 *
 * 모델
 *   generate-showroom 과 같은 프로젝트·같은 GEMINI_API_KEY 시크릿을 씁니다.
 *   gemini-3.1-flash-image → gemini-3-pro-image → gemini-3.1-flash-image-preview
 *   → gemini-2.5-flash-image 순서로, 없거나 실패하면 다음 모델로 넘어갑니다.
 *
 * 준비물
 *   (이미 되어 있음) supabase secrets set GEMINI_API_KEY=...
 *   supabase functions deploy cutout-item        ← JWT 검증은 기본값(true) 그대로
 *
 * 비용 보호
 *   앱은 한 제품당 한 번만 만들고 결과를 Storage 에 저장해 재방문 시 과금이 없습니다.
 *   이 함수도 같은 사용자 기준 시간당 20회, 서버 인스턴스 기준 시간당 150회를
 *   넘으면 모델을 부르지 않고 거절합니다.
 * ============================================================================
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/* ------------------------------------------------------------------ 상수 */

const MODELS = [
  "gemini-3.1-flash-image",           // Nano Banana 2 — 빠르고 결과가 좋은 기본값
  "gemini-3-pro-image",               // Nano Banana Pro — 디테일 우선
  "gemini-3.1-flash-image-preview",
  "gemini-2.5-flash-image",           // Nano Banana — 예비
];

const ASPECTS = ["1:1", "3:4", "4:3", "9:16", "16:9"] as const;
type Aspect = (typeof ASPECTS)[number];

const MAX_IMAGE_BASE64 = 8_000_000;   // 약 6MB
const MODEL_TIMEOUT_MS = 55_000;
const TOTAL_BUDGET_MS = 110_000;
const URL_FETCH_TIMEOUT_MS = 15_000;
const RATE_LIMIT_PER_HOUR = 20;       // 사용자 한 명
const GLOBAL_PER_HOUR = 150;          // 서버 인스턴스 하나

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/* ------------------------------------------------------------------ 유틸 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function fail(error: string, code: string, status = 400): Response {
  return json({ ok: false, error, code }, status);
}

function clip(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function dataUrlToImage(raw: string): { mime: string; data: string } | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  const m = s.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (m) {
    const mime = m[1].toLowerCase().replace("image/jpg", "image/jpeg");
    const data = m[2].replace(/\s+/g, "");
    return data.length >= 100 ? { mime, data } : null;
  }
  if (/^https?:\/\//i.test(s)) return null; // URL 은 따로 받아옵니다
  const data = s.replace(/\s+/g, "");
  return data.length >= 100 ? { mime: "image/jpeg", data } : null;
}

async function fetchImage(url: string): Promise<{ mime: string; data: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(URL_FETCH_TIMEOUT_MS) });
    if (!res.ok) {
      console.error("image url fetch failed", res.status);
      return null;
    }
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!/^image\//.test(type)) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length < 100) return null;
    let binary = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < buf.length; i += CHUNK) {
      binary += String.fromCharCode(...buf.subarray(i, i + CHUNK));
    }
    const data = btoa(binary);
    if (data.length > MAX_IMAGE_BASE64) return null;
    return { mime: type.replace("image/jpg", "image/jpeg"), data };
  } catch (e) {
    console.error("image url fetch error", e);
    return null;
  }
}

/* ---------------------------------------------------------------- 프롬프트 */

function buildPrompt(brand: string, name: string, aspect: Aspect, chroma: boolean): string {
  const label = `${brand} ${name}`.replace(/\s+/g, " ").trim();
  const subject = label
    ? `the ${label} — the luxury piece that appears in the attached photograph`
    : "the single luxury piece (bag, watch, ring, bracelet or necklace) that appears in the attached photograph";

  const head = [
    "Create ONE clean studio product cut-out from the attached real photograph, for a luxury catalogue.",
    "",
    "[The product]",
    `The subject is ${subject}. Keep that exact item: its true silhouette, proportions, angle, material and finish, colour, metal tone, stones and setting, hardware, stitching, engraving and every visible detail exactly as in the photograph. Do not redesign it, do not substitute a similar or generic model, and do not add or remove any part of it.`,
    "",
    "[Remove everything else]",
    "Completely remove from the picture: the hand, fingers, wrist or arm that is holding or wearing it; all skin and body parts; any other ring, bracelet, watch, necklace or accessory that is not the subject; the floor, table, desk, tray or any surface; the room, walls and background; boxes, packaging, shopping bags, cards, receipts, tags and barcodes; every other object and every reflection of the surroundings. Nothing of the original scene may remain.",
    "",
  ];

  /* 크로마키 모드(신규 클라이언트) — 초록 배경. 흰·크림 제품의 테두리가 배경과
     구분되지 않아 깎이던 문제를 없애기 위한 방식. */
  if (chroma) {
    return head.concat([
      "[New setting]",
      "Replace the whole background with one flat, pure chroma-key green: exactly #00FF00 (RGB 0, 255, 0), the identical value in every single pixel, edge to edge, filling the entire frame. It must read as a flat digital colour fill, not a lit surface — no gradient, no vignette, no falloff, no texture, no floor, no horizon line, no shadow of any kind, no reflection, no props, no second object. This green is a technical background to be removed afterwards, nothing else.",
      "",
      "[The product's own colour must stay true]",
      "The green belongs to the background only. Do not let any green reflect on, glow onto or bleed into the product: no green rim or outline along its edges, no green cast in its shadows, gloss, translucency, stitching or highlights. A cream, ivory or white bag must stay cream, ivory or white; a black bag must stay black; metal and stones keep their own tone. Light the product with soft, even, neutral studio light that reveals the material, the metal and the stones naturally, with gentle highlights and no harsh glare.",
      "",
      "[Framing]",
      "The product fills most of the frame, with a small, even green margin around it. The entire product is inside the frame — nothing is cropped or cut off. Sharp focus, high detail, natural, true-to-life colour.",
      "",
      `${aspect} composition, the flat #00FF00 background extending edge to edge.`,
      "",
      "[Strictly avoid]",
      "Any text, letters, numbers, logo overlay, watermark, signature, border, frame, card or label added to the picture. Any human hand, finger or skin. Any extra jewellery or object. Any background other than the flat pure #00FF00 — no white, grey or studio-sweep background, no background texture, colour shift or gradient. Any green glow, green reflection or green edge on the product itself. Any drop shadow or reflection. Any collage, split screen or multiple panels.",
    ]).join("\n");
  }

  /* 기본(구버전 클라이언트) — 기존과 똑같은 순백 배경. 앱이 아직 예전 키잉
     코드를 들고 있어도 결과가 달라지지 않도록 그대로 둡니다. */
  return head.concat([
    "[New setting]",
    "Place the product alone, centred, on a perfectly plain, pure white background (#FFFFFF) — a clean studio e-commerce cut-out. No surface, no horizon line, no gradient, no vignette, no texture, no shadow of any kind, no reflection, no props, no second object. Light it with soft, even, neutral studio light that reveals the material, the metal and the stones naturally, with gentle highlights and no harsh glare.",
    "",
    "[Framing]",
    "The product fills most of the frame, with a small, even white margin around it. The entire product is inside the frame — nothing is cropped or cut off. Sharp focus, high detail, natural, true-to-life colour.",
    "",
    `${aspect} composition, the white background extending edge to edge.`,
    "",
    "[Strictly avoid]",
    "Any text, letters, numbers, logo overlay, watermark, signature, border, frame, card or label added to the picture. Any human hand, finger or skin. Any extra jewellery or object. Any background texture, colour or gradient. Any drop shadow or reflection. Any collage, split screen or multiple panels.",
  ]).join("\n");
}

/* ------------------------------------------------------------- 모델 호출 */

type GemResult =
  | { ok: true; image: { mime: string; data: string }; model: string }
  | { ok: false; kind: "unavailable" | "busy" | "error"; detail: string; model: string };

function readInlineImage(payload: unknown): { mime: string; data: string } | null {
  const cand = (payload as { candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }> })
    ?.candidates?.[0];
  const parts = cand?.content?.parts || [];
  for (const p of parts) {
    const inline = (p as { inlineData?: { mimeType?: string; data?: string } }).inlineData ||
      (p as { inline_data?: { mime_type?: string; data?: string } }).inline_data;
    if (!inline) continue;
    const mime = String(
      (inline as { mimeType?: string }).mimeType || (inline as { mime_type?: string }).mime_type || "image/png",
    );
    const data = String((inline as { data?: string }).data || "");
    if (/^image\//.test(mime) && data.length > 200) return { mime, data };
  }
  return null;
}

function readText(payload: unknown): string {
  const cand = (payload as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    ?.candidates?.[0];
  return (cand?.content?.parts || []).map((p) => p?.text || "").join(" ").trim();
}

async function callModel(
  apiKey: string,
  model: string,
  prompt: string,
  source: { mime: string; data: string },
  aspect: Aspect,
  deadline: number,
): Promise<GemResult> {
  const parts: unknown[] = [
    { inline_data: { mime_type: source.mime, data: source.data } },
    { text: prompt },
  ];

  const baseBody = { contents: [{ role: "user", parts }] };

  // imageConfig(비율)를 모르는 모델이 있으므로, 400 이면 비율 없이 한 번 더 시도합니다.
  const variants = [
    { ...baseBody, generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } } },
    { ...baseBody, generationConfig: { responseModalities: ["IMAGE"] } },
    { ...baseBody, generationConfig: { responseModalities: ["TEXT", "IMAGE"] } },
  ];

  let lastDetail = "";
  for (let i = 0; i < variants.length; i++) {
    const remain = deadline - Date.now();
    if (remain < 5_000) {
      return { ok: false, kind: "error", detail: "시간이 오래 걸려 누끼를 끝내지 못했어요.", model };
    }

    let res: Response;
    try {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(Math.min(MODEL_TIMEOUT_MS, remain)),
          body: JSON.stringify(variants[i]),
        },
      );
    } catch (e) {
      console.error("gemini fetch failed", model, e);
      return { ok: false, kind: "unavailable", detail: "AI 서버에 연결하지 못했어요.", model };
    }

    if (res.status === 404) {
      return { ok: false, kind: "unavailable", detail: "모델을 찾을 수 없습니다.", model };
    }
    if (res.status === 429) {
      return { ok: false, kind: "busy", detail: "요청이 잠시 몰렸어요.", model };
    }

    const raw = await res.text().catch(() => "");
    if (!res.ok) {
      lastDetail = `${res.status} ${raw.slice(0, 300)}`;
      if (
        i < variants.length - 1 &&
        /(aspect|imageConfig|responseModalities|response_modalities|invalid argument|unknown name)/i.test(lastDetail)
      ) {
        continue;
      }
      console.error("gemini error", model, lastDetail);
      return { ok: false, kind: "error", detail: "AI가 누끼를 만들지 못했어요.", model };
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch (_e) {
      return { ok: false, kind: "error", detail: "AI 응답을 읽지 못했어요.", model };
    }

    const image = readInlineImage(payload);
    if (image) return { ok: true, image, model };

    const text = readText(payload);
    const finish = String(
      (payload as { candidates?: Array<{ finishReason?: string }> })?.candidates?.[0]?.finishReason || "",
    );
    lastDetail = `no image (finish=${finish}) ${text.slice(0, 200)}`;
    console.error("gemini returned no image", model, lastDetail);
    if (/SAFETY|BLOCK/i.test(finish)) {
      return {
        ok: false,
        kind: "error",
        detail: "이 사진으로는 누끼를 만들 수 없어요. 다른 사진으로 시도해 주세요.",
        model,
      };
    }
    return { ok: false, kind: "unavailable", detail: lastDetail, model };
  }

  return { ok: false, kind: "error", detail: lastDetail || "AI가 누끼를 만들지 못했어요.", model };
}

/* ------------------------------------------------------------ 사용량 보호 */

const hourly = new Map<string, number[]>();
const globalHourly: number[] = [];

function overLimit(userId: string): boolean {
  const now = Date.now();
  const cut = now - 60 * 60 * 1000;

  const mine = (hourly.get(userId) || []).filter((t) => now - t < cut);
  hourly.set(userId, mine);
  if (mine.length >= RATE_LIMIT_PER_HOUR) return true;

  while (globalHourly.length && now - globalHourly[0] >= cut) globalHourly.shift();
  if (globalHourly.length >= GLOBAL_PER_HOUR) return true;

  mine.push(now);
  globalHourly.push(now);
  if (hourly.size > 800) hourly.clear();
  return false;
}

/* ------------------------------------------------------------- 핸들러 */

Deno.serve(async (req: Request) => {
  const startedAt = Date.now();

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("POST 요청만 받습니다.", "METHOD", 405);

  /* 1) 로그인 확인 */
  const authHeader = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authHeader)) {
    return fail("로그인이 필요합니다. 앱에서 다시 로그인해 주세요.", "NO_AUTH", 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!supabaseUrl || !anonKey) {
    return fail("Supabase 환경 변수를 읽지 못했습니다.", "ENV", 500);
  }

  let userId = "";
  try {
    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) {
      return fail("로그인 세션이 유효하지 않습니다. 다시 로그인해 주세요.", "BAD_SESSION", 401);
    }
    userId = data.user.id;
  } catch (_e) {
    return fail("로그인 확인 중 문제가 생겼습니다.", "AUTH_CHECK", 401);
  }

  /* 2) 요청 */
  let body: { image?: unknown; mimeType?: unknown; brand?: unknown; name?: unknown; aspect?: unknown };
  try {
    body = await req.json();
  } catch (_e) {
    return fail("요청 형식이 올바르지 않습니다.", "BAD_JSON", 400);
  }

  const raw = String(body.image || "").trim();
  if (!raw) {
    return fail("사진이 없습니다. 제품 사진을 다시 올려 주세요.", "NO_IMAGE", 400);
  }

  let source: { mime: string; data: string } | null = null;
  if (/^https?:\/\//i.test(raw)) source = await fetchImage(raw);
  else {
    source = dataUrlToImage(raw);
    if (source) {
      const declared = String(body.mimeType || "").toLowerCase();
      if (/^image\//.test(declared)) source.mime = declared.replace("image/jpg", "image/jpeg");
    }
  }
  if (!source) {
    return fail("사진을 읽지 못했어요. 사진을 다시 확인해 주세요.", "BAD_IMAGE", 400);
  }
  if (source.data.length > MAX_IMAGE_BASE64) {
    return fail("사진 용량이 너무 큽니다. 다시 시도해 주세요.", "IMAGE_TOO_BIG", 413);
  }

  const brand = clip(body.brand, 40);
  const name = clip(body.name, 80);
  const asked = String(body.aspect || "1:1");
  const aspect: Aspect = (ASPECTS as readonly string[]).includes(asked) ? (asked as Aspect) : "1:1";
  /* 배경 키 방식 — 신규 클라이언트만 "green"(크로마키)을 보냅니다.
     값이 없으면 예전 클라이언트이므로 순백 배경으로 똑같이 응답합니다. */
  const chroma = String(body.key || body.background || "").toLowerCase() === "green";

  /* 3) 비용 보호 */
  if (overLimit(userId)) {
    return fail("누끼를 너무 자주 만들고 있어요. 잠시 뒤 다시 시도해 주세요.", "RATE_LIMIT", 429);
  }

  /* 4) Gemini 키 */
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    console.error("GEMINI_API_KEY is not set");
    return fail("AI 누끼 서버 설정이 아직 완료되지 않았습니다.", "NO_KEY", 500);
  }

  /* 5) 생성 */
  const prompt = buildPrompt(brand, name, aspect, chroma);
  const deadline = startedAt + TOTAL_BUDGET_MS;

  let lastError = "";
  let busy = false;
  for (const model of MODELS) {
    if (Date.now() > deadline - 8_000) break;
    const result = await callModel(apiKey, model, prompt, source, aspect, deadline);
    if (result.ok) {
      console.log("cutout generated", {
        model: result.model,
        aspect,
        brand,
        name,
        mime: source.mime,
        srcLen: source.data.length,
        ms: Date.now() - startedAt,
      });
      return json({
        ok: true,
        image: `data:${result.image.mime};base64,${result.image.data}`,
        mimeType: result.image.mime,
        model: result.model,
        aspect,
        ms: Date.now() - startedAt,
      });
    }
    lastError = result.detail;
    if (result.kind === "busy") busy = true;
    console.error("model failed", model, result.kind, result.detail.slice(0, 160));
    if (result.kind === "error" && /안전|만들 수 없어요/.test(result.detail)) break;
  }

  if (busy) {
    return fail("지금 누끼 요청이 많아요. 1분 뒤 다시 시도해 주세요.", "BUSY", 429);
  }
  console.error("cutout failed", lastError.slice(0, 300));
  return fail("누끼를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.", "GEN_FAILED", 502);
});
