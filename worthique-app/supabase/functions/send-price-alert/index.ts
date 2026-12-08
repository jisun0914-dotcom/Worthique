/**
 * 워티크 (Worthique) — 🔔 정가 인상 푸시 (FCM HTTP v1)
 * ============================================================================
 * Edge Function 이름: send-price-alert
 *
 * 정가 인상 소식(`price-alerts.json`)이 갱신된 뒤 폰 상태바 알림을 보냅니다.
 *   1) 부르는 쪽이 '전체 발송' 권한인지 확인하고(서비스 역할 키 또는 크론 키),
 *      아니면 로그인한 본인 토큰으로만 보냅니다.
 *   2) 알림 내용은 요청 본문의 alerts 를 쓰고, 없으면 GitHub Pages 의
 *      price-alerts.json 을 직접 읽어 `new_price > old_price` 인 줄만 씁니다.
 *   3) push_tokens 의 토큰으로 FCM 에 보내고, 죽은 토큰(UNREGISTERED)은 지웁니다.
 *
 * 요청 (POST)
 *   전체 발송 — 매주 월요일 정가 점검이 부르는 방식
 *     curl -X POST "$SUPABASE_URL/functions/v1/send-price-alert" \
 *       -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
 *       -H "Content-Type: application/json" -d '{}'
 *     (또는 -H "x-push-key: $PUSH_ALERT_CRON_KEY")
 *     본문을 비우면 price-alerts.json 을 스스로 읽습니다.
 *
 *   본문 예
 *     { "alerts": [{ "brand":"샤넬", "item":"클래식 플랩백 미디엄",
 *                    "old_price":17900000, "new_price":18800000, "rate":5.0 }],
 *       "dryRun": false }
 *
 * 응답
 *   { ok: true, mode: "broadcast"|"self", sent: n, failed: n, removed: n, recipients: n, title, body }
 *   { ok: true, sent: 0, skipped: "no_alerts" | "no_tokens" }
 *   dryRun: { ok: true, dryRun: true, auth: "ok"|"failed", mode, recipients, title, body }
 *
 * 준비물
 *   supabase secrets set FIREBASE_SERVICE_ACCOUNT_JSON="$(cat firebase-adminsdk-….json)"
 *   supabase secrets set PUSH_ALERT_CRON_KEY="<임의의 긴 문자열>"        # 선택 — 자동 점검용
 *   supabase functions deploy send-price-alert
 *
 * 보안
 *   · 서비스 계정 비공개 키는 오직 이 함수의 시크릿에만 있습니다. 저장소·앱에는 없습니다.
 *   · 전체 발송은 서비스 역할 키나 크론 키를 가진 쪽만 할 수 있습니다.
 *   · 로그인한 사용자는 자기 폰 토큰으로만 받을 수 있습니다(남의 토큰은 읽지 않습니다).
 * ============================================================================
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { accessToken, DEFAULT_PROJECT, readServiceAccount, sendOne, type ServiceAccount } from "./fcm.ts";

const MAX_TOKENS = 2000;
const MAX_TITLE = 60;
const MAX_BODY = 120;
const ALERTS_URL = "https://jisun0914-dotcom.github.io/Worthique/app/price-alerts.json";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Alert = {
  id?: string;
  date?: string;
  brand?: string;
  item?: string;
  old_price?: number | string | null;
  new_price?: number | string | null;
  rate?: number | string | null;
  source?: string | null;
  source_url?: string | null;
};

type Req = {
  alerts?: Alert[];
  updated_at?: string;
  dryRun?: boolean;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function clip(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function won(n: number): string {
  return `${Math.round(n).toLocaleString("ko-KR")}원`;
}

/** 인상(new > old)만 남기고, 금액을 숫자로 정리합니다. */
function cleanAlerts(raw: Alert[]): Alert[] {
  const out: Alert[] = [];
  for (const a of Array.isArray(raw) ? raw : []) {
    if (!a) continue;
    const oldP = num(a.old_price);
    const newP = num(a.new_price);
    if (oldP === null || newP === null || newP <= oldP) continue;
    out.push({
      id: clip(a.id, 60) || undefined,
      date: clip(a.date, 20) || undefined,
      brand: clip(a.brand, 20),
      item: clip(a.item, 60),
      old_price: oldP,
      new_price: newP,
      rate: num(a.rate) ?? Number((((newP - oldP) / oldP) * 100).toFixed(1)),
      source: a.source ? clip(a.source, 30) : undefined,
      source_url: a.source_url ? clip(a.source_url, 300) : undefined,
    });
  }
  return out;
}

/** 알림 제목·본문 — 한 건이면 품목·금액, 여러 건이면 앞의 두 품목 + 외 n건 */
function compose(alerts: Alert[]): { title: string; body: string } {
  const first = alerts[0] || {};
  if (alerts.length === 1) {
    const brand = clip(first.brand, 20);
    const item = clip(first.item, 40);
    const title = clip(`[워티크] ${brand ? brand + " " : ""}정가 인상`, MAX_TITLE);
    const rate = first.rate === null || first.rate === undefined ? "" : ` (+${first.rate}%)`;
    const prices = `${won(Number(first.old_price))} → ${won(Number(first.new_price))}${rate}`;
    const body = clip(item ? `${item} ${prices}` : prices, MAX_BODY);
    return { title, body };
  }
  const names = alerts.slice(0, 2).map((a) => clip(`${a.brand || ""} ${a.item || ""}`, 40)).filter(Boolean);
  const rest = alerts.length - names.length;
  const title = `[워티크] 정가 인상 ${alerts.length}건`;
  const body = clip(`${names.join(", ")}${rest > 0 ? ` 외 ${rest}건` : ""}`, MAX_BODY);
  return { title, body: body || "명품 공식 정가가 올랐어요." };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST 요청만 받습니다." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const cronKey = Deno.env.get("PUSH_ALERT_CRON_KEY") || "";
  if (!supabaseUrl || !anonKey) {
    return json({ error: "Supabase 환경 변수를 읽지 못했습니다." }, 500);
  }
  if (!serviceKey) {
    console.error("SUPABASE_SERVICE_ROLE_KEY 가 없습니다");
    return json({ error: "서버 설정이 아직 완료되지 않았습니다." }, 500);
  }

  // 1) 누가 부르는가 — 전체 발송 / 본인만
  const authHeader = req.headers.get("Authorization") || "";
  const bearer = (/^Bearer\s+(\S+)/i.exec(authHeader) || [])[1] || "";
  const headerCron = req.headers.get("x-push-key") || "";
  const isBroadcast = (!!bearer && bearer === serviceKey) || (!!cronKey && headerCron === cronKey);

  let meId = "";
  if (!isBroadcast) {
    if (!bearer) return json({ error: "로그인이 필요합니다." }, 401);
    const asUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    try {
      const { data, error } = await asUser.auth.getUser();
      if (error || !data?.user) return json({ error: "로그인 세션이 유효하지 않습니다." }, 401);
      meId = data.user.id;
    } catch (_e) {
      return json({ error: "로그인 확인 중 문제가 생겼습니다." }, 401);
    }
  }
  const mode = isBroadcast ? "broadcast" : "self";

  // 2) 요청 본문
  let body: Req = {};
  try {
    const text = await req.text();
    if (text.trim()) body = JSON.parse(text) as Req;
  } catch (_e) {
    return json({ error: "요청 형식이 올바르지 않습니다." }, 400);
  }

  // 3) 알림 내용 — 본문에 없으면 price-alerts.json 을 직접 읽습니다
  let alerts = cleanAlerts(body.alerts || []);
  if (!alerts.length) {
    try {
      const res = await fetch(`${ALERTS_URL}?t=${Date.now()}`, { headers: { "cache-control": "no-cache" } });
      if (res.ok) {
        const payload = await res.json() as { alerts?: Alert[] };
        alerts = cleanAlerts(payload.alerts || []);
      } else {
        console.error("price-alerts.json 응답", res.status);
      }
    } catch (e) {
      console.error("price-alerts.json 읽기 실패", (e as Error).message);
    }
  }
  if (!alerts.length) {
    return json({ ok: true, mode, sent: 0, skipped: "no_alerts" });
  }

  const { title, body: bodyText } = compose(alerts);

  // 4) 받을 토큰
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let query = admin.from("push_tokens").select("token").limit(MAX_TOKENS);
  if (!isBroadcast) query = query.eq("user_id", meId);
  const tr = await query;
  if (tr.error) {
    console.error("push_tokens 조회 실패", tr.error.message);
    return json({ error: "알림 토큰을 읽지 못했습니다." }, 500);
  }
  const tokens = Array.from(
    new Set(((tr.data || []) as { token: string }[]).map((r) => String(r.token || "")).filter(Boolean)),
  );

  // dryRun — 보내지 않고 인증·문구·받는 사람 수만 확인합니다
  if (body.dryRun) {
    let authOk = false;
    try {
      await accessToken(readServiceAccount());
      authOk = true;
    } catch (e) {
      console.error("dryRun 준비 실패", (e as Error).message);
    }
    return json({
      ok: authOk,
      dryRun: true,
      auth: authOk ? "ok" : "failed",
      mode,
      recipients: tokens.length,
      alerts: alerts.length,
      title,
      body: bodyText,
    });
  }

  if (!tokens.length) {
    return json({ ok: true, mode, sent: 0, skipped: "no_tokens", title, body: bodyText });
  }

  // 5) FCM 발송
  let sa: ServiceAccount;
  let bearer2: string;
  try {
    sa = readServiceAccount();
    bearer2 = await accessToken(sa);
  } catch (e) {
    console.error("FCM 인증 준비 실패", (e as Error).message);
    return json({ error: "알림 서버 인증이 준비되지 않았습니다." }, 500);
  }

  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id || DEFAULT_PROJECT}/messages:send`;
  const data: Record<string, string> = {
    type: "price_alert",
    count: String(alerts.length),
    alert_id: clip(alerts[0]?.id, 60) || "",
  };
  const results = await Promise.all(
    tokens.map((t) => sendOne(endpoint, bearer2, t, title, bodyText, data)),
  );

  const stale = tokens.filter((_t, i) => results[i].stale);
  if (stale.length) {
    const del = await admin.from("push_tokens").delete().in("token", stale);
    if (del.error) console.error("오래된 토큰 정리 실패", del.error.message);
  }

  const sent = results.filter((r) => r.ok).length;
  return json({
    ok: true,
    mode,
    alerts: alerts.length,
    sent,
    failed: results.length - sent,
    removed: stale.length,
    recipients: tokens.length,
    title,
    body: bodyText,
    ...(sent === 0 && results.length ? { sample: results[0].error } : {}),
  });
});
