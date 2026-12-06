/**
 * Worthique (워티크) — AI 잡지 화보 생성 (쇼룸 · My Private Gallery)
 * ============================================================================
 * Edge Function 이름: generate-showroom
 *
 * 앱의 [나의 보석함] → `쇼룸` 에서 내 제품 2~5점과 무드·규격을 고르면,
 * 그 제품들의 실제 사진을 참고 이미지로 넣어 **한 장의 매거진 플랫레이 화보**를 만듭니다.
 * (생성 이미지에는 글자를 넣지 않습니다. 워드마크·문구는 앱 Canvas 가 위에 얹습니다.)
 *
 * 요청 (POST, Authorization: Bearer <사용자 access token>)
 *   {
 *     "mode":    "flatlay" | "lookbook",   ← 생략하면 flatlay(제품 화보)
 *     "items":   [{ "brand": "샤넬", "name": "클래식 미디움", "image": "data:image/jpeg;base64,..." },
 *                 { "brand": "까르띠에", "name": "저스트앵끌루 팔찌" }],   ← 사진 없는 제품
 *     "mood":    "silk" | "marble" | "velvet" | "editorial",   ← flatlay 전용
 *     "topTone":    "ivory" | "black" | "beige" | "silver" | "pastel",   ← lookbook 전용
 *     "bottomTone": "black" | "denim" | "ivory" | "beige" | "grey",      ← lookbook 전용
 *     "occasion":   "office" | "date" | "guest" | "dinner" | "weekend",   ← lookbook 전용
 *     "ratio":   "feed" | "story",
 *     "title":   "My Private Gallery",     // 이미지에는 쓰지 않음(앱이 Canvas 로 합성)
 *     "subtitle":"2026년, 나의 작은 컬렉션"
 *   }
 *   · items 는 flatlay 2~5점 · lookbook 1~4점. image 는 data URL · 순수 base64 · https URL 모두 받습니다.
 *   · image 는 선택입니다. 사진 없이 브랜드·이름만 보낸 제품은 모델이 그 명품
 *     모델의 실제 모습(형태·소재·금속·비율·시그니처 디테일)을 알고 그려 넣습니다.
 *   · lookbook 은 고른 제품을 실제로 착용·소지한 유럽 여성 모델의 35mm 스트릿 에디토리얼 화보 1장입니다.
 *     상의·하의 색감 톤과 상황(occasion)에 맞춰 의상을 스타일링하고, 걷거나 기대선 자연스러운 포즈로 그립니다.
 *     사진 위에 얹는 워드마크·문구·페이드는 없습니다 — 순수 풀블리드 화보 그대로입니다.
 *
 * 응답
 *   { ok: true, image: "data:image/jpeg;base64,...", mimeType: "image/jpeg",
 *     model: "gemini-3.1-flash-image", mode: "flatlay" | "lookbook",
 *     ratio: "feed", aspect: "4:5", ms: 8123 }
 *   실패 — { ok: false, error: "사용자에게 보여 줄 한국어 한 줄", code: "..." } (HTTP 4xx/5xx)
 *
 * 모델
 *   gemini-3.1-flash-image (Nano Banana 2) 를 먼저 쓰고, 없거나 실패하면
 *   gemini-3-pro-image → gemini-3.1-flash-image-preview → gemini-2.5-flash-image 순서로 시도합니다.
 *   (2026-12-06 이 키로 확인된 이미지 생성 모델 목록 기준)
 *
 * 준비물
 *   supabase secrets set GEMINI_API_KEY=...      ← identify-item 과 같은 시크릿
 *   supabase functions deploy generate-showroom  ← JWT 검증은 기본값(true) 그대로
 *
 * VIP 잠금 (이중 잠금)
 *   실제 생성은 관리자만. 로그인 사용자의 이메일이 public.worthique_admins 에 있으면
 *   관리자로 보고, 아니면 모델을 부르지 않고 403 VIP_ONLY 로 돌려보냅니다.
 *   (앱은 일반 사용자에게 예시 화보만 보여 주고 이 함수를 부르지 않습니다 —
 *    앱을 거치지 않는 직접 호출까지 막는 것이 이 확인의 목적입니다.)
 *   worthique_admins 는 RLS 로 '본인 이메일 한 줄'만 보이므로 사용자 토큰으로
 *   조회해 한 줄이라도 돌아오면 관리자입니다.
 *
 * 비용 보호
 *   앱이 localStorage 기준 하루 3회(관리자 10회)로 제한하고,
 *   이 함수도 같은 사용자 기준 시간당 20회를 넘으면 거절합니다. (인스턴스 메모리 기준)
 * ============================================================================
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/* ------------------------------------------------------------------ 상수 */

const MODELS = [
  "gemini-3.1-flash-image",           // Nano Banana 2 — 가장 빠르고 결과가 좋았던 기본값
  "gemini-3-pro-image",               // Nano Banana Pro — 디테일 우선
  "gemini-3.1-flash-image-preview",
  "gemini-2.5-flash-image",           // Nano Banana — 예비
];

const MOODS: Record<string, { setting: string; light: string; note: string }> = {
  silk: {
    setting:
      "a bed of softly draped champagne-ivory silk satin with gentle folds, a few soft creases catching the light",
    light: "warm, diffused studio light with a gentle falloff and delicate highlights on metal and leather",
    note: "romantic, warm and quietly opulent",
  },
  marble: {
    setting:
      "a polished white Carrara marble surface with fine grey veining and a clean, calm expanse around the products",
    light: "bright, soft daylight from the upper left with clean, crisp contact shadows",
    note: "bright, architectural and museum-calm",
  },
  velvet: {
    setting:
      "deep black velvet with a soft nap, the fabric falling into quiet shadows around the products",
    light: "a dramatic single-source warm light from the top, deep shadows and restrained gold reflections",
    note: "moody, nocturnal and cinematic",
  },
  editorial: {
    setting:
      "a warm beige seamless studio backdrop with a subtle paper texture, the surface gently lit from above",
    light: "a large softbox light with soft shadows and a refined warm-neutral colour balance",
    note: "neutral, sunlit and editorial",
  },
};

const RATIOS: Record<string, { aspect: string; label: string }> = {
  feed: { aspect: "4:5", label: "피드 · 쓰레드 1080×1350" },
  story: { aspect: "9:16", label: "스토리 1080×1920" },
};

/* 코디 룩북 — 상의·하의 색감 톤. 앱의 컬러 칩과 같은 순서·이름입니다. */
const TOP_TONES: Record<string, { label: string; en: string }> = {
  ivory: { label: "아이보리·화이트", en: "ivory, cream and white" },
  black: { label: "블랙·차콜", en: "black and charcoal" },
  beige: { label: "베이지·카멜", en: "beige, oat and camel" },
  silver: { label: "그레이·실버", en: "soft grey and silver" },
  pastel: { label: "파스텔·네이비", en: "pale pastel and deep navy" },
};

const BOTTOM_TONES: Record<string, { label: string; en: string }> = {
  black: { label: "블랙·차콜", en: "black and charcoal" },
  denim: { label: "생지·데님", en: "raw indigo denim" },
  ivory: { label: "아이보리·크림", en: "ivory and cream" },
  beige: { label: "베이지·브라운", en: "beige and warm brown" },
  grey: { label: "그레이", en: "mid grey" },
};

/* 상황(Occasion) — 고급스러운 의상 구성과 분위기 */
const OCCASIONS: Record<string, { label: string; look: string; mood: string }> = {
  office: {
    label: "출근룩",
    look:
      "a sharply tailored blazer over a fine-gauge knit or a crisp silk shirt, straight-leg tailored trousers or a pencil skirt, closed-toe pointed pumps, minimal and precise",
    mood: "polished, confident and quietly powerful",
  },
  date: {
    label: "데이트",
    look:
      "a soft silk blouse with a fluid bias-cut skirt or slim trousers, delicate slingback heels, romantic and effortless",
    mood: "feminine, warm and softly luminous",
  },
  guest: {
    label: "하객룩",
    look:
      "an elegant cropped tweed jacket with a midi skirt or high-waisted wide trousers, refined pointed pumps, immaculate and formal",
    mood: "graceful, ceremonial and restrained",
  },
  dinner: {
    label: "모임·디너",
    look:
      "a refined satin or crepe top with wide-leg trousers or a long column skirt, sculptural heels, an understated evening polish",
    mood: "evening, sophisticated and slightly dramatic",
  },
  weekend: {
    label: "주말 캐주얼",
    look:
      "an oversized cashmere knit or an open crisp shirt with straight jeans or pleated chinos, loafers or clean leather sneakers, relaxed but considered",
    mood: "relaxed, sunlit and off-duty",
  },
};

const MODES = ["flatlay", "lookbook"] as const;
type Mode = (typeof MODES)[number];

const MIN_ITEMS: Record<Mode, number> = { flatlay: 2, lookbook: 1 };
const MAX_ITEMS: Record<Mode, number> = { flatlay: 5, lookbook: 4 };
const MAX_IMAGE_BASE64 = 4_000_000;     // 장당 약 3MB
const MAX_TOTAL_BASE64 = 14_000_000;    // 전체 약 10MB
const MODEL_TIMEOUT_MS = 55_000;
const TOTAL_BUDGET_MS = 110_000;
const URL_FETCH_TIMEOUT_MS = 12_000;
const RATE_LIMIT_PER_HOUR = 20;
const VIP_ONLY_MESSAGE = "VIP 멤버십 기능입니다. 정식 출시 후 이용할 수 있습니다.";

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

type Item = { brand?: unknown; name?: unknown; image?: unknown };
type PreparedImage = { mime: string; data: string };
type PreparedItem = { brand: string; name: string; image: PreparedImage | null };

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

function buildFlatlayPrompt(items: PreparedItem[], moodKey: string, aspect: string): string {
  const mood = MOODS[moodKey] || MOODS.silk;

  /* 사진이 있는 제품은 참고 이미지 순서(reference photo 1..n)와 짝을 짓고,
     사진이 없는 제품은 브랜드·이름으로 실제 제품을 묘사하게 합니다. */
  let refNo = 0;
  const lines: string[] = [];
  const photoNos: number[] = [];
  const textOnly: { no: number; label: string }[] = [];

  items.forEach((it, i) => {
    const no = i + 1;
    const label = `${it.brand || "제품"} ${it.name || ""}`.replace(/\s+/g, " ").trim();
    if (it.image) {
      refNo += 1;
      photoNos.push(no);
      lines.push(`${no}. ${label} — reference photo ${refNo}`);
    } else {
      textOnly.push({ no, label });
      lines.push(`${no}. ${label} — no photo; drawn from the real product`);
    }
  });

  const sections: string[] = [];

  if (photoNos.length) {
    sections.push(
      `[Products with a reference photo — products ${photoNos.join(", ")}]`,
      `The attached reference images follow that order (the first attached image is product ${photoNos[0]}). Reproduce each of these products faithfully — the exact same shape, silhouette, material, colour, hardware colour, stitching and proportions as in its reference photo. Do not redesign, substitute, duplicate or invent any of them.`,
      "",
    );
  }

  if (textOnly.length) {
    sections.push(
      `[Products with no photo — products ${textOnly.map((t) => t.no).join(", ")}]`,
      "There is no reference image for these. Draw each one exactly as the real, current product sold under that brand and model name, using your own knowledge of it: the true silhouette, material and finish, colour, hardware, proportions and signature details that make it recognisable (clasp, monogram, stone shape and setting, strap, case shape, logo plaque). Keep every piece faithful and immediately identifiable as that model — never approximate it with a similar generic piece, and never invent a fantasy design.",
      ...textOnly.map((t) => `- ${t.label}`),
      "",
    );
  }

  return [
    "Create ONE photorealistic luxury magazine flat-lay photograph, shot from directly above (top-down), for a private collector's editorial feature.",
    "",
    `The ${items.length} products below are the collector's own luxury pieces, all of them shown together in this single photograph. Do not add any product that is not listed below.`,
    "",
    `[The ${items.length} products]`,
    ...lines,
    "",
    ...sections,
    "[Setting]",
    `Place these products together on ${mood.setting}.`,
    `Lighting: ${mood.light}. The overall mood is ${mood.note}.`,
    "Arrange them as an elegant magazine still-life: the largest bag or watch as the hero piece, jewellery or smaller pieces arranged artfully beside it, gentle overlap, everything resting naturally on the surface with believable contact shadows. Nothing floats. Keep every product fully inside the frame with a comfortable margin — nothing cut off at the edges. Lay chains, straps and necklaces in loose, elegant curves; never tangled or knotted.",
    "Leave generous, quiet empty space at the top and at the bottom of the frame — the photograph will be used as a magazine cover with typography added later.",
    "",
    "[Style]",
    "High-end fashion editorial photography, medium-format look, soft diffused lighting, delicate specular highlights on metal and leather, rich but natural colour grading, subtle fine film grain, tack-sharp focus across the products.",
    `Vertical ${aspect} composition, full-bleed, edge to edge.`,
    "",
    "[Strictly avoid]",
    "Any text, letters, numbers, captions, labels, price tags or typography of any kind. Any watermark, signature, border or frame. Any collage, split screen or multiple panels. Any hands, people, mannequins or packaging boxes. Any extra props (flowers, cosmetics, candles, books, trays) — only the listed products and the background surface. Do not reproduce the plain white studio background of the reference photos.",
  ].join("\n");
}

/* 코디 룩북 — 고른 명품을 실제로 착용한 유럽 여성 모델의 스트릿 에디토리얼 화보.
   (자연광·유럽 골목/카페 앞 또는 내추럴 패브릭 스튜디오, 35mm 필름 스트릿 스냅 감성)
   사진이 있는 제품은 참고 이미지 순서(reference photo 1..n)와 짝을 짓고,
   사진이 없는 제품은 브랜드·이름으로 실제 제품을 묘사하게 합니다. */
function buildLookbookPrompt(
  items: PreparedItem[],
  topToneKey: string,
  bottomToneKey: string,
  occasionKey: string,
  aspect: string,
): string {
  const top = TOP_TONES[topToneKey] || TOP_TONES.ivory;
  const bottom = BOTTOM_TONES[bottomToneKey] || BOTTOM_TONES.black;
  const occasion = OCCASIONS[occasionKey] || OCCASIONS.guest;

  let refNo = 0;
  const lines: string[] = [];
  const photoNos: number[] = [];
  const textOnly: { no: number; label: string }[] = [];

  items.forEach((it, i) => {
    const no = i + 1;
    const label = `${it.brand || "제품"} ${it.name || ""}`.replace(/\s+/g, " ").trim();
    if (it.image) {
      refNo += 1;
      photoNos.push(no);
      lines.push(`${no}. ${label} — reference photo ${refNo}`);
    } else {
      textOnly.push({ no, label });
      lines.push(`${no}. ${label} — no photo; drawn from the real product`);
    }
  });

  const sections: string[] = [];

  if (photoNos.length) {
    sections.push(
      `[Pieces with a reference photo — pieces ${photoNos.join(", ")}]`,
      `The attached reference images follow that order (the first attached image is piece ${photoNos[0]}). Reproduce each of these pieces faithfully — the exact same shape, silhouette, material, colour, hardware colour, stitching and proportions as in its reference photo, shown worn or carried in use. Do not redesign, substitute, duplicate or invent any of them.`,
      "",
    );
  }

  if (textOnly.length) {
    sections.push(
      `[Pieces with no photo — pieces ${textOnly.map((t) => t.no).join(", ")}]`,
      "There is no reference image for these. Draw each one exactly as the real, current product sold under that brand and model name, using your own knowledge of it: the true silhouette, material and finish, colour, hardware, proportions and signature details that make it recognisable (clasp, monogram, stone shape and setting, strap, case shape, logo plaque). Keep every piece faithful and immediately identifiable as that model — never approximate it with a similar generic piece, and never invent a fantasy design.",
      ...textOnly.map((t) => `- ${t.label}`),
      "",
    );
  }

  return [
    "Create ONE photorealistic street-style fashion editorial photograph — a candid magazine lookbook image of a real woman wearing a private collector's luxury pieces.",
    "",
    `The ${items.length} pieces below belong to the collector and are the reason for this photograph. They must all appear in the image, actually worn or carried by the model, and must be the sharp, clearly readable focus of the picture. Do not add any handbag, watch or jewellery other than these — no extra accessories of the same kind.`,
    "",
    `[The ${items.length} pieces]`,
    ...lines,
    "",
    ...sections,
    "[The model]",
    "One adult woman model — a European, Caucasian fashion model with natural beauty, minimal makeup, loose natural hair, not a celebrity and not a likeness of any real known person. She looks like a stylish woman photographed on the street, not a catalogue mannequin: relaxed, at ease in her own body, a quiet confident expression, maybe a faint smile, looking away from or briefly toward the camera.",
    "[The styling]",
    `Build the complete outfit around the collector's pieces: the top in ${top.en}, the bottom in ${bottom.en}, styled for a ${occasion.label} (${occasion.look}). The clothing is elegant, modern and expensive-looking in fine natural fabrics — wool, cashmere, silk, crisp cotton, raw denim, leather — with an easy oversized line where it suits the look, and it exists only to frame the collector's pieces, never to compete with them.`,
    "Wear the pieces the way they are really worn: the bag carried in the hand or hanging from the shoulder with its strap falling naturally, the watch on the wrist, rings and bracelets on the fingers and wrist, earrings and necklace at the neck and ear. Keep each piece at its true scale and in its true material and colour — recognisable at a glance.",
    "Each piece appears exactly once in the picture — one bag only, worn once (either in the hand or on the shoulder, never both at the same time), one watch, one necklace. Never repeat or duplicate a piece.",
    `The mood is ${occasion.mood}, but always natural and unhurried rather than posed.`,
    "",
    "[Pose — candid street lookbook]",
    "A relaxed, natural pose caught mid-moment, not a stiff catalogue stance: she is walking unhurriedly down the street with one foot in front of the other and the bag swinging gently, or standing with her weight on one leg and a shoulder leaned against a wall or a café window frame, one hand in a pocket or holding the bag, hair moving slightly in the air.",
    "Full length or three-quarter length, the model large in the frame and clearly the subject. Never a symmetrical, squared-up pose facing the camera with both arms hanging straight — the attitude is off-duty, editorial and lived-in.",
    "",
    "[Setting]",
    "A quiet, warm European side street or café front: old plaster or stone walls in warm cream and ochre, leafy green plants beside a doorway, a chair or small café table at the edge of the frame, warm light falling across the pavement — or, as an alternative, a calm natural-fabric studio with a raw linen or warm plaster backdrop and a worn wooden floor. Real daylight, soft and slightly directional, warm late-afternoon or bright open shade, gentle natural shadows on the ground.",
    "The place should feel like an ordinary beautiful corner of a European city, quietly lived-in rather than a styled set: no signage with text, no brand names on the buildings, no other people in the frame.",
    "",
    `Vertical ${aspect} composition, full-bleed, edge to edge, the photograph filling the whole frame with no border.`,
    "",
    "[Style]",
    "Magazine street-style editorial photography shot on 35mm film: natural available light, shallow depth of field with the background softly out of focus, fine visible film grain, gentle halation around highlights, warm muted colour grading with slightly desaturated olive, cream and brown tones, natural real skin texture, an honest snapshot elegance like a page from a fashion magazine's street report. Tack-sharp on the collector's pieces and the face.",
    "",
    "[Strictly avoid]",
    "Any text, letters, numbers, captions, price tags, magazine logos, watermark, signature, border or typography of any kind added to the picture. Any collage, split screen or multiple panels. More than one person, or a second model, or a passer-by in the background. A studio seamless backdrop with harsh flash, a flat white e-commerce background, or a stiff full-frontal catalogue pose. Extra bags, extra watches, extra rings or necklaces that are not listed. Props such as flowers, cosmetics, candles or books. Distorted anatomy, extra fingers, deformed hands, warped jewellery or a warped bag silhouette.",
  ].join("\n");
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
    const mime = String((inline as { mimeType?: string }).mimeType || (inline as { mime_type?: string }).mime_type || "image/png");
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
  items: PreparedItem[],
  aspect: string,
  deadline: number,
): Promise<GemResult> {
  const parts: unknown[] = [{ text: prompt }];
  /* 사진이 있는 제품만 inline_data 로 붙입니다 (순서 = 프롬프트의 reference photo 순서). */
  items.forEach((it) => {
    if (it.image) parts.push({ inline_data: { mime_type: it.image.mime, data: it.image.data } });
  });

  const baseBody = {
    contents: [{ role: "user", parts }],
  };

  // imageConfig(비율 지정)를 모르는 모델이 있으므로, 400 이면 비율 없이 한 번 더 시도합니다.
  const variants = [
    { ...baseBody, generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } } },
    { ...baseBody, generationConfig: { responseModalities: ["IMAGE"] } },
    { ...baseBody, generationConfig: { responseModalities: ["TEXT", "IMAGE"] } },
  ];

  let lastDetail = "";
  for (let i = 0; i < variants.length; i++) {
    const remain = deadline - Date.now();
    if (remain < 5_000) {
      return { ok: false, kind: "error", detail: "시간이 오래 걸려 화보를 끝내지 못했어요.", model };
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
      // 설정(비율·응답 형식) 문제로 거절된 경우에만 다음 변형을 시도합니다.
      if (i < variants.length - 1 && /(aspect|imageConfig|responseModalities|response_modalities|invalid argument|unknown name)/i.test(lastDetail)) {
        continue;
      }
      console.error("gemini error", model, lastDetail);
      return { ok: false, kind: "error", detail: "AI가 화보를 그리지 못했어요.", model };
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
      return { ok: false, kind: "error", detail: "이 제품 사진으로는 화보를 만들 수 없어요. 다른 사진으로 시도해 주세요.", model };
    }
    // 이미지가 없으면 다음 모델로 넘어갑니다.
    return { ok: false, kind: "unavailable", detail: lastDetail, model };
  }

  return { ok: false, kind: "error", detail: lastDetail || "AI가 화보를 그리지 못했어요.", model };
}

/* ------------------------------------------------------------ 사용량 보호 */

const hourly = new Map<string, number[]>();

function tooMany(userId: string): boolean {
  const now = Date.now();
  const list = (hourly.get(userId) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (list.length >= RATE_LIMIT_PER_HOUR) {
    hourly.set(userId, list);
    return true;
  }
  list.push(now);
  hourly.set(userId, list);
  if (hourly.size > 500) hourly.clear();
  return false;
}

/* ------------------------------------------------------------- 핸들러 */

Deno.serve(async (req: Request) => {
  const startedAt = Date.now();

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("POST 요청만 받습니다.", "METHOD", 405);

  /* 1) 로그인 확인 — 게이트웨이 JWT 검증 위에 한 번 더 확인합니다. */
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
  let userEmail = "";
  let supabase: ReturnType<typeof createClient> | null = null;
  try {
    supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) {
      return fail("로그인 세션이 유효하지 않습니다. 다시 로그인해 주세요.", "BAD_SESSION", 401);
    }
    userId = data.user.id;
    userEmail = String(data.user.email || "").trim().toLowerCase();
  } catch (_e) {
    return fail("로그인 확인 중 문제가 생겼습니다.", "AUTH_CHECK", 401);
  }

  /* 1-2) VIP 잠금 — 관리자(worthique_admins)가 아니면 모델을 부르지 않습니다.
        앱을 거치지 않고 직접 호출해도 여기서 막힙니다. (403 VIP_ONLY) */
  if (!userEmail) {
    return fail(VIP_ONLY_MESSAGE, "VIP_ONLY", 403);
  }
  {
    let isAdmin = false;
    try {
      const { data: adminRows, error: adminError } = await supabase
        .from("worthique_admins")
        .select("email")
        .limit(5);
      if (adminError) {
        console.error("admin check failed", adminError.message);
        return fail("VIP 여부를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", "ADMIN_CHECK", 500);
      }
      isAdmin = (adminRows || []).some(
        (row) => String((row as { email?: string }).email || "").trim().toLowerCase() === userEmail,
      );
    } catch (e) {
      console.error("admin check error", e);
      return fail("VIP 여부를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", "ADMIN_CHECK", 500);
    }
    if (!isAdmin) {
      return fail(VIP_ONLY_MESSAGE, "VIP_ONLY", 403);
    }
  }

  /* 2) 요청 */
  let body: {
    mode?: string;
    items?: Item[];
    mood?: string;
    topTone?: string;
    bottomTone?: string;
    occasion?: string;
    ratio?: string;
    title?: string;
    subtitle?: string;
  };
  try {
    body = await req.json();
  } catch (_e) {
    return fail("요청 형식이 올바르지 않습니다.", "BAD_JSON", 400);
  }

  const modeKey = (String(body.mode || "flatlay").toLowerCase() || "flatlay") as Mode;
  if (modeKey !== "flatlay" && modeKey !== "lookbook") {
    return fail("화보 종류를 다시 골라 주세요.", "BAD_MODE", 400);
  }

  const moodKey = String(body.mood || "silk").toLowerCase();
  if (modeKey === "flatlay" && !MOODS[moodKey]) return fail("화보 무드를 다시 골라 주세요.", "BAD_MOOD", 400);

  /* lookbook — 색감 톤과 상황. 값이 없거나 모르는 값이면 기본값으로 그립니다. */
  const topToneKey = String(body.topTone || "ivory").toLowerCase();
  const bottomToneKey = String(body.bottomTone || "black").toLowerCase();
  const occasionKey = String(body.occasion || "guest").toLowerCase();
  if (modeKey === "lookbook") {
    if (!TOP_TONES[topToneKey]) return fail("상의 색감 톤을 다시 골라 주세요.", "BAD_TOP_TONE", 400);
    if (!BOTTOM_TONES[bottomToneKey]) return fail("하의 색감 톤을 다시 골라 주세요.", "BAD_BOTTOM_TONE", 400);
    if (!OCCASIONS[occasionKey]) return fail("상황을 다시 골라 주세요.", "BAD_OCCASION", 400);
  }

  const ratioKey = String(body.ratio || "feed").toLowerCase();
  if (!RATIOS[ratioKey]) return fail("화보 규격을 다시 골라 주세요.", "BAD_RATIO", 400);

  const minItems = MIN_ITEMS[modeKey];
  const maxItems = MAX_ITEMS[modeKey];
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length < minItems) {
    return fail(
      modeKey === "lookbook"
        ? "코디 룩북에는 제품을 1점 이상 담아 주세요."
        : "화보에는 제품을 2점 이상 담아 주세요.",
      "TOO_FEW",
      400,
    );
  }
  if (rawItems.length > maxItems) {
    return fail(
      modeKey === "lookbook"
        ? "코디 룩북에는 제품을 4점까지 담을 수 있어요."
        : "화보에는 제품을 5점까지 담을 수 있어요.",
      "TOO_MANY",
      400,
    );
  }

  /* 3) 재료 준비 — 사진이 있는 제품은 사진을, 없는 제품은 브랜드·이름만 */
  const items: PreparedItem[] = [];
  let total = 0;
  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i] || ({} as Item);
    const brand = clip(it.brand, 40);
    const name = clip(it.name, 80);
    const raw = String(it.image || "").trim();

    let got: { mime: string; data: string } | null = null;
    if (raw) {
      if (/^https?:\/\//i.test(raw)) got = await fetchImage(raw);
      else got = dataUrlToImage(raw);
      if (!got && !name && !brand) {
        return fail(`${i + 1}번째 제품의 사진을 읽지 못했어요. 사진을 다시 확인해 주세요.`, "BAD_IMAGE", 400);
      }
    }

    if (!got) {
      /* 사진이 없거나 사진을 읽지 못한 경우 — 이름으로 AI가 묘사합니다. */
      if (!name && !brand) {
        return fail(`${i + 1}번째 제품의 이름이나 사진이 없어 화보에 담을 수 없어요.`, "BAD_ITEM", 400);
      }
      items.push({ brand, name, image: null });
      continue;
    }

    if (got.data.length > MAX_IMAGE_BASE64) {
      return fail(`${i + 1}번째 제품의 사진이 너무 큽니다. 다시 시도해 주세요.`, "IMAGE_TOO_BIG", 413);
    }
    total += got.data.length;
    if (total > MAX_TOTAL_BASE64) return fail("사진 용량이 너무 큽니다. 제품 수를 줄여 주세요.", "IMAGES_TOO_BIG", 413);

    items.push({ brand, name, image: got });
  }

  /* 4) 비용 보호 — 같은 사용자가 짧은 시간에 반복하지 않도록 */
  if (tooMany(userId)) {
    return fail("화보를 너무 자주 만들고 있어요. 잠시 뒤 다시 시도해 주세요.", "RATE_LIMIT", 429);
  }

  /* 5) Gemini 키 */
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    console.error("GEMINI_API_KEY is not set");
    return fail("AI 화보 서버 설정이 아직 완료되지 않았습니다.", "NO_KEY", 500);
  }

  /* 6) 생성 */
  const ratio = RATIOS[ratioKey];
  const prompt = modeKey === "lookbook"
    ? buildLookbookPrompt(items, topToneKey, bottomToneKey, occasionKey, ratio.aspect)
    : buildFlatlayPrompt(items, moodKey, ratio.aspect);
  const photoCount = items.filter((it) => it.image).length;
  const deadline = startedAt + TOTAL_BUDGET_MS;

  let lastError = "";
  let busy = false;
  for (const model of MODELS) {
    if (Date.now() > deadline - 8_000) break;
    const result = await callModel(apiKey, model, prompt, items, ratio.aspect, deadline);
    if (result.ok) {
      console.log("showroom generated", {
        mode: modeKey,
        model: result.model,
        mood: modeKey === "flatlay" ? moodKey : undefined,
        topTone: modeKey === "lookbook" ? topToneKey : undefined,
        bottomTone: modeKey === "lookbook" ? bottomToneKey : undefined,
        occasion: modeKey === "lookbook" ? occasionKey : undefined,
        ratio: ratioKey,
        items: items.length,
        photos: photoCount,
        ms: Date.now() - startedAt,
      });
      return json({
        ok: true,
        image: `data:${result.image.mime};base64,${result.image.data}`,
        mimeType: result.image.mime,
        model: result.model,
        mode: modeKey,
        ratio: ratioKey,
        aspect: ratio.aspect,
        label: ratio.label,
        ms: Date.now() - startedAt,
      });
    }
    lastError = result.detail;
    if (result.kind === "busy") busy = true;
    console.error("model failed", model, result.kind, result.detail.slice(0, 160));
    if (result.kind === "error" && /안전|만들 수 없어요/.test(result.detail)) break;
  }

  if (busy) {
    return fail("지금 화보 요청이 많아요. 1분 뒤 다시 시도해 주세요.", "BUSY", 429);
  }
  console.error("showroom failed", lastError.slice(0, 300));
  return fail("화보를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.", "GEN_FAILED", 502);
});
