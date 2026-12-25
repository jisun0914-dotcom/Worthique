/**
 * Worthique (워티크) — 모바일 앱 본체
 * ---------------------------------------------------------------
 * · 로그인: Supabase Google OAuth (웹: 같은 창 / 앱: 시스템 브라우저 + 딥링크)
 * · 데이터: Supabase Postgres + RLS (본인 행만)
 * · 사진  : 비공개 버킷 worthique-photos, 1시간 임시 링크로만 표시
 * · 백업  : JSON 내려받기 (공유 시트 → 다운로드 → 복사 순서로 시도)
 * · 계정 삭제: delete_my_account() RPC
 */
(function () {
  "use strict";

  const CFG = window.WORTHIQUE_CONFIG || {};
  const BRANDS = window.WORTHIQUE_BRANDS || [];
  const QUICK_BRANDS = window.WORTHIQUE_QUICK_BRANDS || [];
  const CATALOG = window.WORTHIQUE_CATALOG || [];
  const BUCKET = CFG.STORAGE_BUCKET || "worthique-photos";
  const CATALOG_HINT = CATALOG.length
    ? `브랜드를 고르면 인기 모델 ${CATALOG.length}개의 2026년 공식 정가가 함께 뜹니다.`
    : "브랜드를 입력하고 제품명을 직접 적어 주세요.";

  /* 공통 정가 DB (Supabase catalog_items) — 있으면 앱 카탈로그를 DB 값으로 바꿔 끼웁니다.
     표가 없거나 네트워크가 막히면 번들 catalog.js 그대로 동작합니다. */
  const CATALOG_BASIS_LABELS = ["공식몰", "보도", "매장가", "가이드"];

  const $ = (id) => document.getElementById(id);

  /* ---------------------------------------------------------------- 상태 */
  const state = {
    user: null,
    profile: null,
    items: [],
    wishlist: [],
    docs: [],
    history: [],
    notices: [],           // 명품 소식 (notices.json — 원격 갱신, 번들 대체)
    priceAlerts: [],       // 정가 인상 품목 (price-alerts.json — 인상만, 비어 있으면 배너 없음)
    priceAlertsUpdatedAt: "",
    urls: {},              // storage path → signed URL
    cutouts: {},           // AI 누끼 storage path → signed URL (없으면 빈 문자열)
    photoRev: {},          // item.id → 사진 교체 시각(로컬) — 같은 cover.jpg 경로를 바꿔도 화보를 다시 그리게
    tab: "vault",
    brandFilter: "전체",
    sortBy: "return",
    vaultFiltered: [],     // 화보에 지금 놓인 제품 (누끼 비율이 도착하면 자리를 다시 잡기 위해)
    vaultSceneSig: "",     // 실크 화보에 마지막으로 그린 제품 서명(같으면 다시 그리지 않음)
    formPhotoFile: null,
    formPhotoPath: "",     // 수정 모드에서 기존 경로
    formPhotoPreviewUrl: "",
    pendingReceiptFile: null,   // 영수증으로 인식된 사진 — 제품 대표 사진이 아니라 보관함으로
    pendingReceiptPreviewUrl: "",
    formSourceType: "미확인",
    formLastChecked: "",
    formCatalogPrice: null,
    formEstimatePrice: null,   // 구글 검색으로 찾은 추정가 (공식몰 확인 필요)
    formEstimateNote: "",      // 추정가 이유 문구 (예: '부터' 최저가 기준)
    wishPhotoFile: null,
    purchaseWishId: null,
    wishSearch: null,          // 위시리스트 상세에서 마지막으로 검색한 정가
    isAdmin: false,            // worthique_admins 에 본인 이메일이 있는지
    visitorShown: false,       // 설정 → 방문자 숫자를 이미 불러왔는지
    wishPriceSupported: false, // wishlist.current_price 열이 있는지 (SQL 실행 여부)
    catAdminQuery: "",
    loading: false
  };

  let sb = null;          // Supabase client
  let initialised = false;

  /* ---------------------------------------------------------------- 유틸 */
  const esc = (v) =>
    String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));

  function fmtKRW(n) {
    if (n === null || n === undefined || n === "" || isNaN(n)) return "미확인";
    return Number(n).toLocaleString("ko-KR") + "원";
  }

  /* 숫자 뒤 단위(원·점·개·장)만 작고 가는 Pretendard 300 — esc()를 거친 HTML에 붙입니다.
     예) "12,400,000원" → 12,400,000<span class="unit">원</span>
     (% 는 상승률 숫자에 붙는 기호라 숫자와 같은 서체로 그대로 둡니다) */
  function withUnits(html) {
    return String(html).replace(/(\d[\d,.]*)(\s*)(원|점|개|장)(?![가-힣])/g,
      (m, num, sp, u) => `${num}<span class="unit">${u}</span>`);
  }

  function fmtSignedKRW(n) {
    if (n > 0) return "+" + n.toLocaleString("ko-KR") + "원";
    if (n < 0) return n.toLocaleString("ko-KR") + "원";
    return "0원";
  }

  /* 히어로 합계 — 숫자는 세리프, '원'은 작은 산세리프로 분리해 두 테마를 같게 */
  function renderHeroTotal(n) {
    const el = $("heroTotal");
    if (!el) return;
    if (n === null || n === undefined || n === "" || isNaN(n)) {
      el.textContent = "미확인";
      return;
    }
    el.innerHTML = `${Number(n).toLocaleString("ko-KR")}<span class="hero-won">원</span>`;
  }

  function parseNumInput(val) {
    const s = String(val || "").replace(/[^\d]/g, "");
    return s ? parseInt(s, 10) : null;
  }

  function uuid() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    } catch (e) {
      return `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function formatDate(iso) {
    if (!iso) return "—";
    const s = String(iso).slice(0, 10);
    const [y, m, d] = s.split("-");
    return y && m && d ? `${y}. ${m}. ${d}` : s;
  }

  function formatDateTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return String(iso).slice(0, 16).replace("T", " ");
    const pad = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function getBrandInfo(name) {
    return BRANDS.find((b) => b.name === name) || { name: name, en: name || "W", home: "", color: "#C5A46D" };
  }

  /* 사진이 없을 때 쓰는 얼굴 — 보석함 실크 메달과 같은 브랜드 영문 2글자 이니셜.
     한글 브랜드는 등록된 영문명(BVLGARI → BV)을, 알 수 없는 브랜드는 W를 씁니다. */
  function brandMonogram(name) {
    const info = getBrandInfo(name);
    const src = String(info.en || name || "W").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const latin = src.replace(/[^A-Za-z]/g, "");
    return latin.slice(0, 2).toUpperCase() || "W";
  }

  // AI가 'PRADA'처럼 영문으로 읽은 브랜드를 앱의 한국어 표기('프라다')로 맞춥니다.
  function normalizeBrandName(raw) {
    const v = String(raw || "").trim();
    if (!v) return "";
    const nv = normText(v);
    if (!nv) return v;
    const hit = BRANDS.find((b) => {
      const nn = normText(b.name);
      const en = normText(b.en);
      return nn === nv || (en && en === nv) || (en && en.length >= 3 && (en.indexOf(nv) >= 0 || nv.indexOf(en) >= 0))
        || (nn.length >= 2 && nn.indexOf(nv) >= 0);
    });
    return hit ? hit.name : v;
  }

  function showToast(msg) {
    const t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
  }

  function attachCommaFormatter(el) {
    if (!el) return;
    el.addEventListener("input", () => {
      const raw = el.value.replace(/[^\d]/g, "");
      el.value = raw ? Number(raw).toLocaleString("ko-KR") : "";
    });
  }

  function openModal(id) { const el = $(id); if (el) el.classList.add("open"); }
  function closeModal(id) {
    const el = $(id);
    if (el) {
      el.classList.remove("open");
      if (id === "confirmModal") el.classList.remove("above-lock");
    }
  }

  /* ------------------------------------------------------------ 명품 소식
     앱에 고정된 소식이 아니라 GitHub Pages의 notices.json을 실행 중에 받아와
     앱 업데이트 없이도 모든 사용자에게 새 소식을 전할 수 있습니다.
     실패하면 ① 마지막으로 받아 둔 사본 → ② 앱에 묶인 notices.json → ③ 기본 배열 순서로 대체. */
  const NEWS_REMOTE_URL = "https://jisun0914-dotcom.github.io/Worthique/app/notices.json";
  const NEWS_SEEN_KEY = "worthique_news_seen";
  const NEWS_CACHE_KEY = "worthique_news_cache";

  const DEFAULT_NOTICES = [
    {
      id: "2026-12-06-01",
      date: "2026. 12. 06",
      tag: "오픈",
      title: "워티크 오픈 · 명품 소식 안내",
      body: "보유 제품을 등록하면 구매가와 현재 공식 정가를 함께 남길 수 있어요.\n브랜드 정가 변동과 주요 명품 소식은 이곳에서 전해드릴게요."
    }
  ];

  function normaliseNotices(list) {
    return (Array.isArray(list) ? list : [])
      .filter((n) => n && n.id != null && n.title)
      .map((n) => ({
        id: String(n.id),
        date: n.date ? String(n.date) : "",
        tag: n.tag ? String(n.tag) : "",
        title: String(n.title),
        body: n.body ? String(n.body) : ""
      }))
      .sort((a, b) => b.id.localeCompare(a.id));
  }

  function readStored(key) {
    try { return localStorage.getItem(key) || ""; } catch (e) { return ""; }
  }

  function writeStored(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* 저장이 막혀도 화면은 동작 */ }
  }

  function applyNotices(list) {
    const items = normaliseNotices(list);
    if (!items.length) return false;
    state.notices = items;
    return true;
  }

  function readNoticeCache() {
    const raw = readStored(NEWS_CACHE_KEY);
    if (!raw) return [];
    try {
      const obj = JSON.parse(raw);
      return normaliseNotices(obj && obj.items);
    } catch (e) { return []; }
  }

  function writeNoticeCache(items) {
    writeStored(NEWS_CACHE_KEY, JSON.stringify({ fetched_at: new Date().toISOString(), items }));
  }

  function latestNoticeId() {
    return state.notices.length ? state.notices[0].id : "";
  }

  function markNoticesSeen() {
    const id = latestNoticeId();
    if (id) writeStored(NEWS_SEEN_KEY, id);
  }

  function hasUnreadNotice() {
    const id = latestNoticeId();
    return !!id && id !== readStored(NEWS_SEEN_KEY);
  }

  function renderNewsBadge() {
    const dot = $("alertBadge");
    if (!dot) return;
    dot.classList.toggle("on", hasUnreadNotice());
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  let noticesFetching = null;
  function refreshNotices() {
    if (noticesFetching) return noticesFetching;
    noticesFetching = (async () => {
      let updated = false;
      try {
        const data = await fetchJson(NEWS_REMOTE_URL + "?t=" + Date.now());
        if (applyNotices(data)) { writeNoticeCache(state.notices); updated = true; }
      } catch (e) {
        if (!state.notices.length) {
          const cached = readNoticeCache();
          if (cached.length) { state.notices = cached; updated = true; }
          else {
            try {
              const bundled = await fetchJson("notices.json?t=" + Date.now());
              if (!applyNotices(bundled)) applyNotices(DEFAULT_NOTICES);
            } catch (e2) {
              applyNotices(DEFAULT_NOTICES);
            }
            updated = true;
          }
        }
      }
      if (!state.notices.length) applyNotices(DEFAULT_NOTICES);
      renderNewsBadge();
      const modal = $("newsModal");
      if (updated && modal && modal.classList.contains("open")) {
        renderNewsList();
        markNoticesSeen();
        renderNewsBadge();
      }
      return state.notices;
    })();
    return noticesFetching.finally(() => { noticesFetching = null; });
  }

  let newsSeenOnOpen = null;   // 모달을 열 때의 '읽음' 상태 — 열린 동안 새 소식 표시가 사라지지 않게

  function renderNewsList() {
    const list = $("newsList");
    if (!list) return;
    if (!state.notices.length) {
      list.innerHTML = `<div class="empty-state"><div class="empty-desc">소식을 불러오는 중이에요.</div></div>`;
      return;
    }
    const seen = newsSeenOnOpen != null ? newsSeenOnOpen : readStored(NEWS_SEEN_KEY);
    const priceEntry = state.priceAlerts.length
      ? `<button class="pa-news-entry" type="button" data-open-price-alerts>
           <span class="pa-news-diamond" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2.9 4.7 9.4 12 21.1 19.3 9.4Z"/><path d="M4.7 9.4h14.6M9.1 9.4 12 2.9l2.9 6.5"/></svg></span>
           <span class="pa-news-entry-text">정가 인상 소식 <b>${state.priceAlerts.length}건</b></span>
           <span class="pa-chevron" aria-hidden="true">›</span>
         </button>`
      : "";
    list.innerHTML = priceEntry + state.notices.map((n) => {
      const isNew = !seen || n.id > seen;
      return `
        <article class="news-item">
          <div class="news-meta">
            ${n.tag ? `<span class="news-tag">${esc(n.tag)}</span>` : ""}
            <span class="card-sub num" style="margin:0;">${esc(n.date)}</span>
            ${isNew ? `<span class="news-tag new">NEW</span>` : ""}
          </div>
          <div class="news-title">${esc(n.title)}</div>
          ${n.body ? `<div class="news-body">${esc(n.body)}</div>` : ""}
        </article>`;
    }).join("");
  }

  function openNewsModal() {
    if (!state.notices.length) applyNotices(readNoticeCache().length ? readNoticeCache() : DEFAULT_NOTICES);
    newsSeenOnOpen = readStored(NEWS_SEEN_KEY);
    renderNewsList();
    openModal("newsModal");
    markNoticesSeen();
    renderNewsBadge();
    refreshNotices();
  }

  /* ------------------------------------------------------------ 정가 인상 알림
     브랜드가 공식 정가를 '올린' 품목만 모아 홈 위쪽에 얇게 한 줄 띄웁니다.
     데이터는 GitHub Pages 의 price-alerts.json — 매주 월요일 9시 점검이 갱신하며,
     앱 업데이트 없이 다음 실행부터 모든 기기에 반영됩니다.
     · alerts 가 비어 있으면 배너를 아예 그리지 않습니다(빈 배너 없음).
     · 배너의 ✕ 는 그 알림 묶음에 대해서만 숨기고, 새 인상이 들어오면 다시 뜨립니다. */
  const PRICE_ALERTS_REMOTE_URL = "https://jisun0914-dotcom.github.io/Worthique/app/price-alerts.json";
  const PRICE_ALERTS_CACHE_KEY = "worthique_price_alerts_cache";
  const PRICE_ALERTS_HIDE_KEY = "worthique_price_alerts_hidden";

  function numOrNull(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(String(v).replace(/[^\d.-]/g, ""));
    return isNaN(n) ? null : n;
  }

  function normalisePriceAlerts(payload) {
    const raw = payload && Array.isArray(payload.alerts)
      ? payload.alerts
      : (Array.isArray(payload) ? payload : []);
    const list = [];
    raw.forEach((a, i) => {
      if (!a) return;
      const brand = String(a.brand || "").trim();
      const item = String(a.item || a.name || "").trim();
      const oldP = numOrNull(a.old_price != null ? a.old_price : a.oldPrice);
      const newP = numOrNull(a.new_price != null ? a.new_price : a.newPrice);
      /* 인상만 — 가격이 같거나 내린 줄은 이 배너에 올리지 않습니다. */
      if (!brand || !item || oldP == null || newP == null || newP <= oldP) return;
      let rate = numOrNull(a.rate != null ? a.rate : (a.pct != null ? a.pct : null));
      if (rate == null) rate = Math.round(((newP - oldP) / oldP) * 1000) / 10;
      const date = String(a.date || a.effective_date || "").trim();
      const sourceUrl = String(a.source_url || a.sourceUrl || "").trim();
      list.push({
        id: String(a.id || `${brand}-${item}-${date}` || i),
        date,
        brand,
        item,
        oldPrice: oldP,
        newPrice: newP,
        rate: Math.abs(rate),
        source: a.source ? String(a.source).trim() : "",
        sourceUrl: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : "",
        note: a.note ? String(a.note).trim() : ""
      });
    });
    list.sort((x, y) => (y.date || "").localeCompare(x.date || "")
      || x.brand.localeCompare(y.brand) || x.item.localeCompare(y.item));
    return list;
  }

  function applyPriceAlerts(payload) {
    state.priceAlerts = normalisePriceAlerts(payload);
    state.priceAlertsUpdatedAt = String((payload && payload.updated_at) || "");
    return state.priceAlerts;
  }

  function readPriceAlertsCache() {
    const raw = readStored(PRICE_ALERTS_CACHE_KEY);
    if (!raw) return null;
    try {
      const obj = JSON.parse(raw);
      return obj && obj.payload ? obj.payload : null;
    } catch (e) { return null; }
  }

  function writePriceAlertsCache(payload) {
    writeStored(PRICE_ALERTS_CACHE_KEY, JSON.stringify({ fetched_at: new Date().toISOString(), payload }));
  }

  function priceAlertSignature() {
    if (!state.priceAlerts.length) return "";
    return `${state.priceAlertsUpdatedAt || state.priceAlerts[0].id}#${state.priceAlerts.length}`;
  }

  function fmtAlertDate(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ""));
    return m ? `${m[1]}. ${m[2]}. ${m[3]}.` : String(v || "");
  }

  function fmtRate(rate) {
    const n = Number(rate || 0);
    return `+${(Math.round(n * 10) / 10).toFixed(1)}%`;
  }

  function renderPriceAlertBanner() {
    const wrap = $("priceAlertBanner");
    if (!wrap) return;
    const list = state.priceAlerts || [];
    const sig = priceAlertSignature();
    const hiddenByUser = !!sig && readStored(PRICE_ALERTS_HIDE_KEY) === sig;
    if (!list.length || hiddenByUser) {
      wrap.hidden = true;
      wrap.classList.remove("in");
      return;
    }
    const brands = [];
    list.forEach((a) => { if (brands.indexOf(a.brand) < 0) brands.push(a.brand); });
    const brandText = brands.slice(0, 2).join(" · ") + (brands.length > 2 ? ` 외 ${brands.length - 2}곳` : "");
    const maxRate = list.reduce((m, a) => Math.max(m, a.rate || 0), 0);
    const text = $("priceAlertBannerText");
    if (text) {
      text.textContent = `${brandText} · ${list.length}개 품목${maxRate > 0 ? ` · 최대 ${fmtRate(maxRate).replace("+", "")}` : ""}`;
    }
    wrap.setAttribute("aria-label", `정가 인상 소식 ${list.length}건 보기`);
    wrap.hidden = false;
    requestAnimationFrame(() => wrap.classList.add("in"));
  }

  function renderPriceAlertList() {
    const listEl = $("priceAlertList");
    if (!listEl) return;
    const list = state.priceAlerts || [];
    if (!list.length) {
      listEl.innerHTML = `<div class="empty-state"><div class="empty-desc">지금은 정가가 오른 품목이 없어요.</div></div>`;
      return;
    }
    listEl.innerHTML = list.map((a) => {
      const meta = [fmtAlertDate(a.date)].filter(Boolean);
      const src = a.source
        ? (a.sourceUrl
          ? `<a href="${esc(a.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.source)}</a>`
          : esc(a.source))
        : "";
      if (src) meta.push(src);
      return `
        <article class="pa-item">
          <div class="pa-item-top">
            <span class="pa-brand">${esc(a.brand)}</span>
            <span class="pa-rate">${esc(fmtRate(a.rate))}</span>
          </div>
          <div class="pa-item-name">${esc(a.item)}</div>
          <div class="pa-price">
            <span class="pa-old num">${withUnits(esc(fmtKRW(a.oldPrice)))}</span>
            <span class="pa-arrow" aria-hidden="true">→</span>
            <span class="pa-new num">${withUnits(esc(fmtKRW(a.newPrice)))}</span>
          </div>
          ${a.note ? `<div class="pa-note">${esc(a.note)}</div>` : ""}
          ${meta.length ? `<div class="pa-meta">${meta.join(" · ")}</div>` : ""}
        </article>`;
    }).join("");
  }

  function renderPriceAlertFoot() {
    const foot = $("priceAlertFoot");
    if (!foot) return;
    const when = state.priceAlertsUpdatedAt ? `${fmtAlertDate(state.priceAlertsUpdatedAt)} 기준 · ` : "";
    foot.textContent = `${when}매주 월요일 오전 9시에 공식 정가를 확인해 반영합니다.`;
  }

  function openPriceAlertModal() {
    renderPriceAlertList();
    renderPriceAlertFoot();
    openModal("priceAlertModal");
    refreshPriceAlerts();
  }

  function hidePriceAlertBanner() {
    const sig = priceAlertSignature();
    if (sig) writeStored(PRICE_ALERTS_HIDE_KEY, sig);
    renderPriceAlertBanner();
  }

  let priceAlertsFetching = null;
  function refreshPriceAlerts() {
    if (priceAlertsFetching) return priceAlertsFetching;
    priceAlertsFetching = (async () => {
      let payload = null;
      try {
        payload = await fetchJson(PRICE_ALERTS_REMOTE_URL + "?t=" + Date.now());
      } catch (e) {
        payload = readPriceAlertsCache();
        if (!payload) {
          try { payload = await fetchJson("price-alerts.json?t=" + Date.now()); } catch (e2) { payload = null; }
        }
      }
      if (payload) {
        applyPriceAlerts(payload);
        if (payload && Array.isArray(payload.alerts)) writePriceAlertsCache(payload);
      }
      renderPriceAlertBanner();
      renderPriceAlertFoot();
      const modal = $("priceAlertModal");
      if (modal && modal.classList.contains("open")) renderPriceAlertList();
      return state.priceAlerts;
    })();
    return priceAlertsFetching.finally(() => { priceAlertsFetching = null; });
  }

  /* ------------------------------------------------------------ 날짜 달력
     네이티브 date 다이얼로그는 안드로이드에서 흰 글씨가 크림 배경에 묻혀
     읽을 수 없었습니다. 그래서 앱 안에서 직접 그리는 달력 모달로 바꿉니다. */
  const DP_WEEK = ["일", "월", "화", "수", "목", "금", "토"];
  const dpState = { inputId: null, year: 0, month: 0, picked: "" };
  let dpYearsKey = "";

  function pad2(n) { return String(n).padStart(2, "0"); }

  /* 입력칸에는 한국식으로 보여 주고, 실제 값(ISO)은 data-iso에 둡니다 */
  function dateFieldIso(id) {
    const el = $(id);
    if (!el) return "";
    if (el.dataset && el.dataset.iso) return el.dataset.iso;
    const p = parseIsoDate(el.value);
    return p ? isoDate(p.y, p.m, p.d) : "";
  }

  function setDateField(id, iso) {
    const el = $(id);
    if (!el) return;
    const p = parseIsoDate(iso);
    if (!p) {
      el.value = "";
      if (el.dataset) delete el.dataset.iso;
      return;
    }
    el.dataset.iso = isoDate(p.y, p.m, p.d);
    el.value = `${p.y}. ${pad2(p.m)}. ${pad2(p.d)}.`;
  }

  function parseIsoDate(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || "").trim());
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12) return null;
    if (d < 1 || d > new Date(y, mo, 0).getDate()) return null;
    return { y: y, m: mo, d: d };
  }

  function isoDate(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }

  function dpWeekdayIndex(y, m, d) { return new Date(y, m - 1, d).getDay(); }

  function dpSetValue(iso) {
    const el = dpState.inputId ? $(dpState.inputId) : null;
    if (!el) return;
    setDateField(dpState.inputId, iso);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function openDatePicker(inputId) {
    const el = $(inputId);
    if (!el) return;
    const picked = parseIsoDate(dateFieldIso(inputId));
    const base = picked || parseIsoDate(todayStr()) || { y: new Date().getFullYear(), m: 1, d: 1 };
    dpState.inputId = inputId;
    // 값이 비어 있으면 오늘을 미리 골라 둡니다 — 예전 네이티브 달력도 오늘을 헤더에 보였습니다.
    dpState.picked = picked ? isoDate(picked.y, picked.m, picked.d) : todayStr();
    dpState.year = base.y;
    dpState.month = base.m;
    renderDatePicker();
    openModal("datePickerModal");
    // 모달이 화면에 붙은 뒤에 고른 연도 칩을 가운데로 (숨은 상태에서는 좌표가 0이라 안 됩니다)
    requestAnimationFrame(dpCenterYearChip);
    setTimeout(dpCenterYearChip, 60);
  }

  function dpCenterYearChip() {
    const wrap = $("dpYears");
    if (!wrap) return;
    const on = wrap.querySelector(".dp-year.on");
    if (!on) return;
    const w = wrap.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    if (!w.width) return;
    wrap.scrollLeft += (r.left - w.left) - (w.width - r.width) / 2;
  }

  function renderDatePicker() {
    const y = dpState.year;
    const m = dpState.month;
    const picked = parseIsoDate(dpState.picked);

    $("dpMonthLabel").textContent = `${y}년 ${m}월`;

    const hero = $("dpSelectedLabel");
    if (picked) {
      hero.textContent = `${picked.y}년 ${picked.m}월 ${picked.d}일 (${DP_WEEK[dpWeekdayIndex(picked.y, picked.m, picked.d)]})`;
      hero.classList.remove("placeholder");
      $("dpSelectedHint").textContent = "이 날짜로 설정됩니다";
    } else {
      hero.textContent = "날짜를 선택하세요";
      hero.classList.add("placeholder");
      $("dpSelectedHint").textContent = `${y}년 ${m}월에서 하루를 골라 주세요`;
    }

    /* 연도 빠른 선택 — 최근 12년 + 내년, 고른 해가 범위 밖이면 함께 넣습니다 */
    const thisYear = Number(todayStr().slice(0, 4));
    let from = thisYear - 11;
    let to = thisYear + 1;
    if (picked && picked.y < from) from = picked.y;
    if (picked && picked.y > to) to = picked.y;
    const key = `${from}:${to}`;
    if (key !== dpYearsKey) {
      let chips = "";
      for (let yy = from; yy <= to; yy++) {
        chips += `<button type="button" class="dp-year" data-dp-year="${yy}">${yy}</button>`;
      }
      $("dpYears").innerHTML = chips;
      dpYearsKey = key;
    }
    Array.prototype.forEach.call($("dpYears").children, (b) => {
      const yy = Number(b.dataset.dpYear);
      b.classList.toggle("on", yy === y);
      b.classList.toggle("now", yy === thisYear);
    });

    /* 날짜 격자 — 일요일 시작 */
    const firstDay = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    const today = todayStr();
    let html = "";
    for (let i = 0; i < firstDay; i++) html += `<span class="dp-day empty" aria-hidden="true"></span>`;
    for (let d = 1; d <= days; d++) {
      const wd = (firstDay + d - 1) % 7;
      const iso = isoDate(y, m, d);
      const cls = ["dp-day"];
      if (wd === 0) cls.push("sun");
      if (wd === 6) cls.push("sat");
      if (iso === today) cls.push("today");
      if (iso === dpState.picked) cls.push("selected");
      html += `<button type="button" class="${cls.join(" ")}" data-dp-day="${d}" aria-label="${y}년 ${m}월 ${d}일 ${DP_WEEK[wd]}요일"${iso === dpState.picked ? ' aria-pressed="true"' : ""}>${d}</button>`;
    }
    const tail = (7 - ((firstDay + days) % 7)) % 7;
    for (let i = 0; i < tail; i++) html += `<span class="dp-day empty" aria-hidden="true"></span>`;
    $("dpGrid").innerHTML = html;
  }

  function dpShiftMonth(delta) {
    let y = dpState.year;
    let m = dpState.month + delta;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    dpState.year = y;
    dpState.month = m;
    renderDatePicker();
  }

  function bindDatePicker() {
    ["fPurchaseDate", "pPurchaseDate"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("click", () => openDatePicker(id));
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDatePicker(id); }
      });
    });

    $("btnCloseDatePicker").addEventListener("click", () => closeModal("datePickerModal"));
    $("dpCancel").addEventListener("click", () => closeModal("datePickerModal"));
    $("dpPrevMonth").addEventListener("click", () => dpShiftMonth(-1));
    $("dpNextMonth").addEventListener("click", () => dpShiftMonth(1));

    $("dpYears").addEventListener("click", (e) => {
      const b = e.target.closest("[data-dp-year]");
      if (!b) return;
      dpState.year = Number(b.dataset.dpYear);
      renderDatePicker();
      dpCenterYearChip();
    });

    $("dpGrid").addEventListener("click", (e) => {
      const b = e.target.closest("[data-dp-day]");
      if (!b) return;
      dpState.picked = isoDate(dpState.year, dpState.month, Number(b.dataset.dpDay));
      renderDatePicker();
    });

    $("dpClear").addEventListener("click", () => {
      dpSetValue("");
      closeModal("datePickerModal");
      showToast("구매일을 지웠어요.");
    });

    $("dpApply").addEventListener("click", () => {
      if (!dpState.picked) { showToast("달력에서 날짜를 먼저 골라 주세요."); return; }
      dpSetValue(dpState.picked);
      closeModal("datePickerModal");
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("datePickerModal").classList.contains("open")) closeModal("datePickerModal");
    });
  }

  function askConfirm(opts) {
    $("confirmTitle").textContent = opts.title || "확인";
    $("confirmBody").innerHTML = opts.body || "";
    const ok = $("btnConfirmOk");
    ok.textContent = opts.okLabel || "확인";
    ok.className = "btn " + (opts.gold ? "btn-gold" : "btn-danger");
    ok.style.flex = "1";
    ok.onclick = async () => {
      closeModal("confirmModal");
      try {
        await opts.onOk();
      } catch (e) {
        showToast(errorMessage(e));
      }
    };
    openModal("confirmModal");
  }

  function errorMessage(e) {
    if (!e) return "알 수 없는 오류가 발생했어요.";
    if (typeof e === "string") return e;
    const msg = e.message || e.error_description || e.details || "";
    if (/JWT|session|refresh token/i.test(msg)) return "로그인이 만료되었어요. 다시 로그인해 주세요.";
    if (/row-level security|violates row-level/i.test(msg)) return "권한이 없어 처리하지 못했어요. 다시 로그인해 주세요.";
    if (/fetch|network|Failed to fetch/i.test(msg)) return "네트워크에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
    if (/PGRST205|Could not find the table|relation .* does not exist/i.test(msg)) {
      return "서버 준비가 아직 끝나지 않았어요. Supabase SQL Editor에서 supabase/schema.sql 을 실행해 주세요.";
    }
    if (/provider is not enabled|Unsupported provider|validation_failed/i.test(msg)) {
      return "구글 로그인이 아직 켜지지 않았어요. Supabase → Authentication → Providers 에서 Google 을 켜 주세요.";
    }
    if (/redirect.*not allowed|Invalid redirect/i.test(msg)) {
      return "로그인 후 돌아올 주소가 Supabase에 등록되지 않았어요. Redirect URLs 를 확인해 주세요.";
    }
    if (/maximum allowed size|too large|exceeded the maximum|Payload too large/i.test(msg)) {
      return "파일이 너무 커요. 사진·서류는 5MB 이하로 올려 주세요.";
    }
    if (/mime type|content type/i.test(msg)) {
      return "올릴 수 없는 파일 형식이에요. 사진(JPG·PNG) 또는 PDF 를 선택해 주세요.";
    }
    return msg || "처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
  }

  /* ------------------------------------------------------- 화면 테마 설정 */
  const THEME_KEY = "worthique_theme";
  const THEME_META = { dark: "#0B0B0D", ivory: "#F7F3EC" };

  function getTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === "dark" ? "dark" : "ivory";
    } catch (e) { return "ivory"; }
  }

  function applyTheme(theme, persist) {
    const t = theme === "ivory" ? "ivory" : "dark";
    const root = document.documentElement;
    root.classList.toggle("theme-dark", t === "dark");
    root.setAttribute("data-theme", t);

    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute("content", THEME_META[t]);
    const cs = document.querySelector('meta[name="color-scheme"]');
    if (cs) cs.setAttribute("content", t === "dark" ? "dark" : "light");

    document.querySelectorAll(".theme-option").forEach((b) => {
      const on = b.dataset.theme === t;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });

    if (persist) {
      try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
    }
    return t;
  }

  function bindThemeSwitch() {
    applyTheme(getTheme(), false);
    document.querySelectorAll(".theme-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = applyTheme(btn.dataset.theme, true);
        showToast(t === "dark" ? "다크 럭셔리로 변경되었습니다." : "아이보리 부티크로 변경되었습니다.");
      });
    });
  }

  /* ------------------------------------------- AI 사진 · 영수증 자동 인식 */
  const AI_ENDPOINT_PATH = "/functions/v1/identify-item";
  const AI_MAX_SIDE = 1024;
  const AI_UNAVAILABLE_NOTICE = "AI 인식 서버가 아직 연결되지 않았습니다. 직접 입력해 주세요.";

  function aiEndpoint() {
    const base = String(CFG.SUPABASE_URL || "").replace(/\/+$/, "");
    return base ? base + AI_ENDPOINT_PATH : "";
  }

  function aiCatalogSummary() {
    return CATALOG.map((it) => ({
      brand: it.brand,
      name: it.name,
      spec: it.spec,
      official_price: Number(it.current_price) || null
    }));
  }

  const SEARCH_PRICE_NOTE = "검색 추정가 · 공식몰 확인 필요";
  const EST_BADGE_DEFAULT = "검색 추정가 (공식몰 확인 필요)";

  function showPriceEstimateBadge(on, label) {
    const badge = $("priceEstBadge");
    if (!badge) return;
    badge.textContent = on && label ? String(label) : EST_BADGE_DEFAULT;
    badge.hidden = !on;
  }

  // 구글 검색으로 찾은 추정가로 '현재 공식 정가' 칸을 채웁니다.
  // 확인된 카탈로그 정가와 섞이지 않도록 출처를 '검색 추정가'로 남깁니다.
  // priceNote: 서버가 보낸 이유 문구(예: "공식몰 최저가(~부터) 기준 추정가 · 옵션별 가격 확인 필요")
  function applySearchedPrice(price, placeNote, priceNote, basis) {
    if (!(price > 0)) return;
    const note = String(priceNote || "").trim() || SEARCH_PRICE_NOTE;
    const fromMin = basis === "from" || /부터/.test(note) || /부터/.test(String(placeNote || ""));
    // 배지에 이유가 이미 있으므로, 출처 쪽에 붙은 같은 문구는 한 번만 보이게 덜어 냅니다.
    const source = String(placeNote || "").trim().replace(/\s*[·,]\s*옵션별 가격 확인 필요\s*$/, "");
    $("fCurrentPrice").value = Number(price).toLocaleString("ko-KR");
    state.formCatalogPrice = null;
    state.formEstimatePrice = Number(price);
    state.formEstimateNote = note;
    state.formSourceType = "검색 추정가";
    state.formLastChecked = todayStr();
    // 가격 입력칸 바로 아래 배지에 왜 추정가인지(특히 '부터' 최저가)를 그대로 보여 줍니다.
    showPriceEstimateBadge(true, fromMin && note.indexOf("부터") < 0
      ? "공식몰 최저가(~부터) 기준 추정가 · 옵션별 가격 확인 필요"
      : note);
    $("lookupStatus").innerHTML =
      `<strong class="num">${esc(fmtKRW(price))}</strong> · <strong>${esc(note)}</strong>` +
      (source ? ` · ${esc(source)}` : "") +
      (fromMin
        ? " — 다이아·골드·사이즈 옵션에 따라 실제 가격이 달라요. 등록 전에 공식몰에서 확인해 주세요."
        : " — 등록 전에 공식 홈페이지에서 한 번 더 확인해 주세요.");
  }

  function clearPriceEstimate() {
    state.formEstimatePrice = null;
    state.formEstimateNote = "";
    showPriceEstimateBadge(false);
  }

  function setAiStatus(text, kind) {
    const el = $("aiStatus");
    if (!el) return;
    el.classList.remove("notice", "error");
    if (kind) el.classList.add(kind);
    el.textContent = text;
  }

  function normalizeIsoDate(v) {
    if (!v) return "";
    const m = String(v).match(/(\d{4})\D{0,3}(\d{1,2})\D{0,3}(\d{1,2})/);
    if (!m) return "";
    const mm = String(m[2]).padStart(2, "0");
    const dd = String(m[3]).padStart(2, "0");
    return `${m[1]}-${mm}-${dd}`;
  }

  function aiPanelOpen() {
    const panel = $("aiResult");
    if (panel) panel.hidden = false;
  }

  function resetAiPanel() {
    const panel = $("aiResult");
    const list = $("aiCandidates");
    if (panel) panel.hidden = true;
    if (list) list.innerHTML = "";
    setAiStatus("");
  }

  async function handleAiPhoto(file) {
    if (!file) return;
    aiPanelOpen();
    $("aiCandidates").innerHTML = "";

    if (!/^image\//.test(file.type || "image/")) {
      setAiStatus("사진 파일만 인식할 수 있어요. JPG · PNG 사진으로 다시 시도해 주세요.", "notice");
      return;
    }

    setAiStatus("사진을 읽는 중이에요…");
    const dataUrl = await new Promise((resolve) => compressImage(file, AI_MAX_SIDE, resolve));
    if (!dataUrl) {
      setAiStatus("사진을 읽지 못했어요. 다른 사진으로 다시 시도해 주세요.", "notice");
      return;
    }

    const endpoint = aiEndpoint();
    if (!endpoint) {
      setAiStatus(AI_UNAVAILABLE_NOTICE, "notice");
      return;
    }

    const { data } = await sb.auth.getSession();
    const token = (data && data.session && data.session.access_token) || "";
    if (!token) {
      setAiStatus("로그인 세션이 만료되어 인식할 수 없어요. 다시 로그인해 주세요.", "error");
      return;
    }

    setAiStatus("AI가 제품과 영수증을 확인하고 있어요…");

    let res;
    try {
      const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token };
      if (CFG.SUPABASE_ANON_KEY) headers.apikey = CFG.SUPABASE_ANON_KEY;
      res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          imageBase64: dataUrl.split(",")[1] || "",
          mimeType: "image/jpeg",
          catalogSummary: aiCatalogSummary()
        })
      });
    } catch (e) {
      setAiStatus(AI_UNAVAILABLE_NOTICE, "notice");
      return;
    }

    if (res.status === 404 || res.status === 405 || res.status >= 500) {
      setAiStatus(AI_UNAVAILABLE_NOTICE, "notice");
      return;
    }
    if (res.status === 401 || res.status === 403) {
      setAiStatus("로그인 세션이 만료되어 인식할 수 없어요. 다시 로그인해 주세요.", "error");
      return;
    }

    let payload = null;
    try { payload = await res.json(); } catch (e) { payload = null; }
    if (!res.ok) {
      const msg = (payload && (payload.message || payload.error)) || `AI 인식에 실패했어요 (HTTP ${res.status}). 직접 입력해 주세요.`;
      setAiStatus(String(msg), "notice");
      return;
    }

    const candidates = Array.isArray(payload && payload.candidates) ? payload.candidates : [];
    if (!candidates.length) {
      setAiStatus("사진에서 제품을 찾지 못했어요. 직접 입력해 주세요.", "notice");
      return;
    }
    renderAiCandidates(candidates.slice(0, 3), file, payload && payload.kind);
  }

  function renderAiCandidates(candidates, file, kind) {
    const listEl = $("aiCandidates");
    if (!listEl) return;
    setAiStatus("인식된 후보예요. 맞는 것을 누르면 아래 폼에 채워 드려요.");

    listEl.innerHTML = candidates.map((c, i) => {
      if (c && c.brand) c.brand = normalizeBrandName(c.brand);
      const price = Number(c.official_price || c.officialPrice || 0);
      const searched = Number(c.searched_price || c.searchedPrice || 0);
      const pPrice = Number(c.purchase_price || c.purchasePrice || 0);
      const conf = typeof c.confidence === "number" ? Math.round(Math.max(0, Math.min(1, c.confidence)) * 100) : null;
      // 검색으로도 정가를 못 찾았을 때는 이유를 함께 보여 줍니다. (예: "공식몰 가격 비공개 품목")
      const priceFailNote = (!price && !searched)
        ? String(c.price_place_note || c.pricePlaceNote || c.price_reason || c.priceReason || "").trim()
        : "";
      const meta = [
        price > 0 ? `${fmtKRW(price)} 정가`
          : (searched > 0
            ? (String(c.price_source_note || c.priceSourceNote || "").trim()
              ? `${fmtKRW(searched)} · ${String(c.price_source_note || c.priceSourceNote).trim()}`
              : `검색 추정가 ${fmtKRW(searched)} · 공식몰 확인 필요`)
            : "정가 미확인"),
        pPrice > 0 ? `구매가 ${fmtKRW(pPrice)}` : "",
        c.purchase_date ? formatDate(normalizeIsoDate(c.purchase_date) || c.purchase_date) : ""
      ].filter(Boolean).join(" · ");
      return `
        <button type="button" class="ai-candidate" data-ai-idx="${i}">
          <span class="ac-head">
            <span class="ac-brand">${esc(c.brand || "브랜드 미확인")}</span>
            ${conf !== null ? `<span class="ac-conf num">${conf}%</span>` : ""}
          </span>
          <span class="ac-name">${esc(c.name || "제품명 미확인")}${c.spec ? ` <span class="ac-spec">${esc(c.spec)}</span>` : ""}</span>
          <span class="ac-meta num">${esc(meta)}</span>
          ${c.reason ? `<span class="ac-reason">${esc(c.reason)}</span>` : ""}
          ${priceFailNote ? `<span class="ac-reason">${esc(priceFailNote)}</span>` : ""}
        </button>`;
    }).join("");

    listEl.querySelectorAll("[data-ai-idx]").forEach((el) => {
      el.addEventListener("click", () => applyAiCandidate(candidates[Number(el.dataset.aiIdx)], file, kind));
    });
  }

  function applyAiCandidate(c, file, kind) {
    if (!c) return;
    const brand = normalizeBrandName(String(c.brand || "").trim());
    const name = String(c.name || "").trim();
    const spec = String(c.spec || "").trim();

    // 같은 제품이 카탈로그에 있으면 그 공식 정가를 우선 사용합니다. (스펙까지 비슷한 항목)
    const hit = findCatalogMatch(brand, name, spec);

    if (brand) $("fBrand").value = brand;
    if (name) $("fName").value = name;
    if (spec) $("fSpec").value = spec;

    // 다른 브랜드의 공식 URL 이 남아 있으면 그 브랜드의 홈으로 바꿉니다.
    const brandHome = getBrandInfo(brand).home || "";
    const currentUrl = $("fSourceUrl").value.trim();
    const otherBrandHome = BRANDS.some((b) => b.home && b.home === currentUrl && b.name !== brand);
    if (brandHome && (!currentUrl || otherBrandHome)) $("fSourceUrl").value = brandHome;

    if (hit) {
      applyCatalogToItemForm(hit);
      if (spec) $("fSpec").value = spec;
    } else {
      const price = parseNumInput(c.official_price !== undefined && c.official_price !== null ? c.official_price : c.officialPrice);
      const searched = parseNumInput(c.searched_price !== undefined && c.searched_price !== null ? c.searched_price : c.searchedPrice);
      if (price && price > 0) {
        $("fCurrentPrice").value = price.toLocaleString("ko-KR");
        state.formCatalogPrice = null;
        state.formSourceType = "직접 입력";
        state.formLastChecked = "";
        clearPriceEstimate();
        $("lookupStatus").innerHTML =
          `<strong class="up">AI가 읽은 정가 ${esc(fmtKRW(price))}</strong> · 등록 전에 공식 홈페이지에서 한 번 더 확인해 주세요.`;
      } else if (searched && searched > 0) {
        // 카탈로그에 없는 제품 — 구글 검색으로 찾은 추정가를 채웁니다.
        applySearchedPrice(
          searched,
          String(c.price_place_note || c.pricePlaceNote || "").trim(),
          String(c.price_source_note || c.priceSourceNote || "").trim(),
          String(c.price_basis || c.priceBasis || "").trim()
        );
      } else {
        // 정가를 못 채웠으면 이유를 폼 아래에 남깁니다.
        const failNote = String(c.price_place_note || c.pricePlaceNote || c.price_reason || c.priceReason || "").trim();
        if (failNote) {
          $("lookupStatus").textContent = failNote;
        }
      }
    }

    // 영수증/보증서라면 구매일·구매가·구매처도 함께 채웁니다.
    const pPrice = parseNumInput(c.purchase_price !== undefined && c.purchase_price !== null ? c.purchase_price : c.purchasePrice);
    const pDate = normalizeIsoDate(c.purchase_date || c.purchaseDate);
    const pPlace = String(c.place || c.purchase_place || "").trim();
    if (pDate) setDateField("fPurchaseDate", pDate);
    if (pPrice && pPrice > 0) $("fPurchasePrice").value = pPrice.toLocaleString("ko-KR");
    if (pPlace) $("fPurchasePlace").value = pPlace;

    // 영수증·보증서로 인식되면 제품 대표 사진(photo_path)이 아니라
    // '영수증 · 보증서 보관함'(item_documents)으로 보냅니다.
    const isReceipt = (c.kind || kind) === "receipt";
    if (isReceipt) setPendingReceipt(file);
    else if (state.pendingReceiptFile && state.pendingReceiptFile === file) clearPendingReceipt();

    renderQuickChips("fBrand", "quickBrandChips");
    switchTab("add");
    const form = $("itemForm");
    if (form && form.scrollIntoView) form.scrollIntoView({ behavior: "smooth", block: "start" });
    showToast(isReceipt
      ? "영수증에서 읽은 내용을 채웠어요. 사진은 '영수증 · 보증서 보관함'에 따로 저장됩니다."
      : "사진에서 읽은 내용을 채웠어요. 확인하고 등록해 주세요.");
  }

  /* 영수증 · 보증서 대기 슬롯 ------------------------------------------------
     AI가 영수증으로 읽은 사진은 제품 카드 썸네일(photo_path)이 아니라
     등록 직후 '영수증 · 보증서 보관함'(item_documents)으로 저장합니다. */
  function setPendingReceipt(file) {
    if (!file) return;
    if (state.pendingReceiptPreviewUrl && state.pendingReceiptPreviewUrl.indexOf("blob:") === 0) {
      URL.revokeObjectURL(state.pendingReceiptPreviewUrl);
    }
    // 영수증 사진은 대표 사진 슬롯에서 내립니다.
    state.formPhotoFile = null;
    if (state.formPhotoPreviewUrl && state.formPhotoPreviewUrl.indexOf("blob:") === 0) {
      URL.revokeObjectURL(state.formPhotoPreviewUrl);
      state.formPhotoPreviewUrl = "";
    }
    const input = $("fPhotoInput");
    if (input) input.value = "";
    const cam = $("fPhotoCameraInput");
    if (cam) cam.value = "";

    state.pendingReceiptFile = file;
    state.pendingReceiptPreviewUrl = URL.createObjectURL(file);
    renderPendingReceipt();
    updateFormPhotoPreview();
  }

  function clearPendingReceipt() {
    if (state.pendingReceiptPreviewUrl && state.pendingReceiptPreviewUrl.indexOf("blob:") === 0) {
      URL.revokeObjectURL(state.pendingReceiptPreviewUrl);
    }
    state.pendingReceiptFile = null;
    state.pendingReceiptPreviewUrl = "";
    renderPendingReceipt();
  }

  function renderPendingReceipt() {
    const slot = $("pendingReceiptSlot");
    if (!slot) return;
    if (!state.pendingReceiptFile) {
      slot.hidden = true;
      const thumb = $("pendingReceiptThumb");
      if (thumb) thumb.innerHTML = "";
      return;
    }
    slot.hidden = false;
    const thumb = $("pendingReceiptThumb");
    if (thumb && state.pendingReceiptPreviewUrl) {
      thumb.innerHTML = `<img src="${esc(state.pendingReceiptPreviewUrl)}" alt="영수증 미리보기"/>`;
    }
    const note = $("pendingReceiptNote");
    if (note) {
      note.textContent = "영수증으로 인식되어 제품 대표 사진 대신 '영수증 · 보증서 보관함'에 따로 저장됩니다.";
    }
  }

  function bindPhotoAi() {
    const gallery = $("fPhotoInput");
    const camera = $("fPhotoCameraInput");
    if (!gallery || !camera) return;

    const cameraBtn = $("btnPickPhotoCamera");
    if (cameraBtn) cameraBtn.addEventListener("click", () => camera.click());

    const removeReceiptBtn = $("btnRemovePendingReceipt");
    if (removeReceiptBtn) {
      removeReceiptBtn.addEventListener("click", () => {
        clearPendingReceipt();
        updateFormPhotoPreview();
        showToast("영수증 사진을 뺐어요.");
      });
    }

    // 사진을 고르면 → 등록 폼 사진으로 붙이고, 바로 AI 인식을 시작합니다.
    [gallery, camera].forEach((input) => {
      input.addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        state.formPhotoFile = f;
        if (state.formPhotoPreviewUrl && state.formPhotoPreviewUrl.indexOf("blob:") === 0) {
          URL.revokeObjectURL(state.formPhotoPreviewUrl);
        }
        state.formPhotoPreviewUrl = URL.createObjectURL(f);
        updateFormPhotoPreview();
        // AI 인식은 자동으로 돌리되, 실패해도 직접 입력은 그대로 가능합니다.
        Promise.resolve()
          .then(() => handleAiPhoto(f))
          .catch(() => setAiStatus("AI 인식 중 문제가 생겼어요. 직접 입력해 주세요.", "notice"));
      });
    });
  }

  /* -------------------------------------------------------------- 네이티브 */
  function isNative() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  }

  function plugin(name) {
    try {
      return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;
    } catch (e) { return null; }
  }

  /* ============================================================ 🔔 정가 인상 푸시 (FCM)
     안드로이드 설치 앱에서만 켭니다 (웹에서는 조용히 지나갑니다 — 브라우저 알림은 쓰지 않아요).
     · 로그인한 뒤 → 알림 권한 → PushNotifications.register() → 받은 FCM 토큰을
       Supabase public.push_tokens 에 적습니다 (user_id · token · platform).
     · 정가 인상이 확인되면 Edge Function send-price-alert 가 이 토큰으로
       `[워티크] 샤넬 클래식 플랩백 5.0% 인상` 같은 알림을 보냅니다.
     · 앱이 켜져 있을 때 알림이 오면 토스트로 알려 주고 정가 인상 배너를 새로 받아옵니다.
     푸시가 실패해도 앱의 나머지 기능(보석함·룩북·정가 배너)은 그대로 동작합니다. */
  const PUSH_CHANNEL = "worthique_price_alerts";
  let pushToken = "";        // 이 기기의 FCM 토큰
  let pushStarted = false;   // 리스너는 한 번만 붙입니다
  let pushSaving = false;
  const pushListeners = [];

  function pushPlugin() {
    if (!isNative()) return null;
    const P = plugin("PushNotifications");
    return (P && P.addListener) ? P : null;
  }

  async function startPush() {
    const P = pushPlugin();
    if (!P || !sb || !state.user) return;
    if (pushStarted) { savePushToken(); return; }   // 다른 계정으로 로그인하면 토큰만 다시 적습니다
    pushStarted = true;
    try {
      if (P.createChannel) {
        await P.createChannel({
          id: PUSH_CHANNEL,
          name: "정가 인상 알림",
          description: "명품 공식 정가가 오를 때 알려 드려요.",
          importance: 4,
          visibility: 1,
          vibration: true
        });
      }
      pushListeners.push(await P.addListener("registration", (t) => {
        const v = (t && t.value) || "";
        if (!v) return;
        pushToken = v;
        savePushToken();
      }));
      pushListeners.push(await P.addListener("registrationError", (e) => {
        console.warn("[worthique] 정가 알림 등록 실패", (e && e.error) || e);
      }));
      pushListeners.push(await P.addListener("pushNotificationReceived", (n) => {
        onPushReceived(n);
      }));
      pushListeners.push(await P.addListener("pushNotificationActionPerformed", (a) => {
        onPushTapped(a);
      }));
      let perm = await P.checkPermissions();
      if (!perm || perm.receive === "prompt" || perm.receive === "prompt-with-rationale") {
        perm = await P.requestPermissions();
      }
      if (!perm || perm.receive !== "granted") return;   // 알림을 끈 분은 조용히 지나갑니다
      await P.register();
    } catch (e) {
      console.warn("[worthique] 정가 알림 시작 실패", e && (e.message || e));
    }
  }

  async function savePushToken() {
    if (!pushToken || !sb || !state.user || pushSaving) return;
    pushSaving = true;
    try {
      await sb.from("push_tokens").upsert({
        user_id: state.user.id,
        token: pushToken,
        platform: "android",
        updated_at: new Date().toISOString()
      }, { onConflict: "user_id,token" });
    } catch (e) {
      /* 표가 아직 없거나 잠깐 끊겨도 앱은 그대로 — 다음에 다시 적습니다 */
    } finally {
      pushSaving = false;
    }
  }

  async function clearPushToken() {
    if (!pushToken || !sb) return;
    try { await sb.from("push_tokens").delete().eq("token", pushToken); } catch (e) {}
    pushToken = "";
  }

  function pushTextOf(n) {
    const t = (n && (n.title || (n.notification && n.notification.title))) || "";
    const b = (n && (n.body || (n.notification && n.notification.body))) || "";
    return b || t;
  }

  function onPushReceived(n) {
    const msg = pushTextOf(n);
    if (msg) showToast(msg);
    // 알림이 왔다는 것은 정가 인상 소식이 갱신됐다는 뜻 — 배너를 새로 받아옵니다.
    try { refreshPriceAlerts(); } catch (e) {}
  }

  function onPushTapped(a) {
    const n = (a && a.notification) || {};
    const data = n.data || {};
    try {
      if (data.type === "price_alert") {
        switchTab("vault");
        refreshPriceAlerts().then(() => {
          const banner = $("priceAlertBanner");
          if (banner && !banner.hidden) {
            banner.scrollIntoView({ block: "start", behavior: "smooth" });
          }
        }).catch(() => {});
      }
    } catch (e) {
      console.warn("[worthique] 알림 이동 실패", e && (e.message || e));
    }
  }

  function authRedirectUrl() {
    if (isNative()) return CFG.NATIVE_REDIRECT_URL || "kr.worthique.app://login-callback";
    // index.html 로 열든 폴더 주소로 열든 같은 리디렉션 주소가 되게 합니다.
    const path = window.location.pathname.replace(/index\.html?$/i, "");
    return window.location.origin + path;
  }

  /* ============================================================ 🔒 앱 잠금 (디지털 금고)
     4자리 PIN으로 앱을 보호합니다.
     · 저장: 기기 랜덤 salt(16바이트 hex) + SHA-256(salt + ":" + pin) 해시만 localStorage에
       적습니다 (worthique_app_lock_v1). PIN 원본은 저장하거나 콘솔에 남기지 않습니다.
     · 잠금 시점: 로그인 상태로 앱을 열 때 · 백그라운드에서 돌아올 때(2초 이상 머문 경우)
       — 사진 선택/촬영 피커를 쓰느라 잠깐 나갔다 온 경우는 잠그지 않습니다.
     · 5회 연속 오입력 → 30초 대기. PIN을 잊으면 로그아웃 후 재로그인으로 초기화(서버 데이터 유지).
     · 안드로이드 앱: 지문·얼굴 생체인증(@aparajita/capacitor-biometric-auth)을 잠금 화면이 열리거나
       백그라운드에서 돌아올 때 한 번 자동으로 띄우고, 취소·실패하면 4자리 PIN 키패드로 풉니다. */
  const LOCK_KEY = "worthique_app_lock_v1";
  const LOCK_GUARD_KEY = "worthique_app_lock_guard_v1";
  const LOCK_MAX_FAILS = 5;
  const LOCK_COOLDOWN_MS = 30000;
  const LOCK_RESUME_GRACE_MS = 2000;
  const LOCK_PICKER_GRACE_MS = 120000;   // 피커를 연 뒤 최대 이만큼은 복귀 시 잠금을 한 번 건너뜁니다
  const LOCK_PICKER_DONE_MS = 10000;     // 피커에서 사진을 고르거나 취소한 직후의 복귀도 같은 방식으로 건너뜁니다
  const LOCK_BIO_GRACE_MS = 1500;        // 생체인증 창을 열고 닫는 사이의 복귀 이벤트로 다시 띄우지 않도록

  const lockUi = {
    open: false,
    mode: "unlock",        // unlock | enable | change | disable
    step: "unlock",        // unlock | verify | new | confirm
    buffer: "",
    firstPin: "",
    busy: false,
    timer: null,
    hiddenAt: 0,
    pickerUntil: 0,         // 사진·서류 피커를 쓰는 동안 — 이 시각 전에 돌아오면 잠그지 않습니다
    bioAvailable: false,    // 이 기기에서 지문·얼굴 생체인증을 쓸 수 있는지 (네이티브 앱 전용)
    bioType: 0,             // 3 = 지문, 4 = 얼굴 (안드로이드 BiometryType)
    bioBusy: false,         // 생체인증 창이 떠 있는 동안
    bioPromptAt: 0          // 생체인증 창을 열거나 닫은 시각
  };

  function readLockRecord() {
    try {
      const rec = JSON.parse(localStorage.getItem(LOCK_KEY) || "null");
      if (rec && typeof rec === "object" && typeof rec.salt === "string" && typeof rec.hash === "string" && rec.salt && rec.hash) {
        return rec;
      }
    } catch (e) {}
    return null;
  }

  function lockEnabledFor(user) {
    if (!user) return false;
    const rec = readLockRecord();
    if (!rec) return false;
    if (rec.uid && rec.uid !== user.id) return false;
    return true;
  }

  function clearLockRecord() {
    try { localStorage.removeItem(LOCK_KEY); } catch (e) {}
  }

  function readLockGuard() {
    try {
      const g = JSON.parse(localStorage.getItem(LOCK_GUARD_KEY) || "null");
      if (g && typeof g === "object") return { fails: Number(g.fails) || 0, until: Number(g.until) || 0 };
    } catch (e) {}
    return { fails: 0, until: 0 };
  }

  function writeLockGuard(g) {
    try { localStorage.setItem(LOCK_GUARD_KEY, JSON.stringify(g)); } catch (e) {}
  }

  function clearLockGuard() {
    try { localStorage.removeItem(LOCK_GUARD_KEY); } catch (e) {}
  }

  function lockCryptoOk() {
    return !!(window.crypto && window.crypto.subtle &&
      typeof window.crypto.subtle.digest === "function" &&
      typeof window.crypto.getRandomValues === "function" &&
      typeof TextEncoder === "function");
  }

  function lockRandomSalt() {
    const a = new Uint8Array(16);
    window.crypto.getRandomValues(a);
    return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function lockToHex(buf) {
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function lockHashPin(pin, salt) {
    const data = new TextEncoder().encode(salt + ":" + pin);
    const digest = await window.crypto.subtle.digest("SHA-256", data);
    return lockToHex(digest);
  }

  function lockSameHash(a, b) {
    a = String(a || "");
    b = String(b || "");
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  async function saveLockRecord(pin) {
    if (!lockCryptoOk()) throw new Error("이 브라우저에서는 안전한 잠금을 사용할 수 없어요.");
    const salt = lockRandomSalt();
    const hash = await lockHashPin(pin, salt);
    const prev = readLockRecord();
    const rec = {
      v: 1,
      uid: (state.user && state.user.id) || (prev && prev.uid) || "",
      salt: salt,
      hash: hash,
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(LOCK_KEY, JSON.stringify(rec));
    clearLockGuard();
  }

  async function verifyStoredPin(pin) {
    const rec = readLockRecord();
    if (!rec) return false;
    const h = await lockHashPin(pin, rec.salt);
    return lockSameHash(h, rec.hash);
  }

  /* ------------------------------------------------------ 지문·얼굴 생체인증
     안드로이드 앱에서만 씁니다(@aparajita/capacitor-biometric-auth).
     · 기기에 지문·얼굴이 등록돼 있으면 잠금 화면(unlock)이 열리거나 백그라운드에서 돌아올 때
       자동으로 한 번 띄우고, 성공하면 바로 잠금을 풉니다(PIN 오입력 횟수도 초기화).
     · 취소·실패·미지원·웹 환경에서는 조용히 4자리 PIN 키패드로 폴백합니다.
     · 키패드 좌하단 지문 버튼(생체인증 가능 기기에서만 표시)으로 언제든 다시 띄울 수 있습니다. */
  function lockBiometricPlugin() {
    if (!isNative()) return null;
    const P = plugin("BiometricAuthNative");
    return (P && typeof P.checkBiometry === "function" && typeof P.internalAuthenticate === "function") ? P : null;
  }

  function lockBioLabel() {
    return lockUi.bioType === 4 ? "얼굴로 잠금 해제" : "지문으로 잠금 해제";
  }

  function updateLockBioButton() {
    const btn = $("lockBiometric");
    if (!btn) return;
    const show = !!(lockUi.bioAvailable && lockUi.open && lockUi.mode === "unlock");
    btn.classList.toggle("hidden", !show);
    btn.setAttribute("aria-label", lockBioLabel());
    btn.title = lockBioLabel();
  }

  async function refreshLockBiometric() {
    const P = lockBiometricPlugin();
    if (!P) { lockUi.bioAvailable = false; updateLockBioButton(); return false; }
    try {
      const info = await P.checkBiometry();
      lockUi.bioAvailable = !!(info && info.isAvailable);
      lockUi.bioType = (info && Number(info.biometryType)) || 0;
    } catch (e) {
      lockUi.bioAvailable = false;
    }
    updateLockBioButton();
    return lockUi.bioAvailable;
  }

  async function promptBiometricUnlock() {
    if (!lockUi.open || lockUi.mode !== "unlock" || lockUi.bioBusy) return false;
    const P = lockBiometricPlugin();
    if (!P || !lockUi.bioAvailable) return false;
    lockUi.bioBusy = true;
    lockUi.bioPromptAt = Date.now();
    try {
      await P.internalAuthenticate({
        reason: "보석함 잠금을 해제합니다.",
        androidTitle: "워티크 잠금 해제",
        androidSubtitle: lockUi.bioType === 4 ? "얼굴을 인식해 주세요." : "지문을 인식해 주세요.",
        cancelTitle: "PIN 입력",
        allowDeviceCredential: false,
        androidConfirmationRequired: true,
        androidBiometryStrength: 0   /* weak — 지문·얼굴 모두 허용 */
      });
      /* 성공 — 잠금 해제 + PIN 오입력 횟수 초기화 */
      clearLockGuard();
      stopLockCooldownTicker();
      lockUi.busy = false;
      closeLockScreen();
      refreshAppLockUi();
      return true;
    } catch (e) {
      /* 취소·실패는 조용히 PIN 키패드로 폴백합니다. */
      const code = (e && e.code) || "";
      if (code === "biometryNotAvailable" || code === "biometryNotEnrolled") {
        lockUi.bioAvailable = false;
        updateLockBioButton();
      }
      setLockMsg("");
      return false;
    } finally {
      lockUi.bioBusy = false;
      lockUi.bioPromptAt = Date.now();
    }
  }

  /* 잠금 화면(unlock)이 열리거나 복귀했을 때 자동으로 한 번 띄웁니다. */
  async function autoBiometricUnlock() {
    if (!lockUi.open || lockUi.mode !== "unlock" || lockUi.bioBusy) return;
    if (!lockBiometricPlugin()) return;
    if (!lockUi.bioAvailable && !(await refreshLockBiometric())) return;
    if (!lockUi.open || lockUi.mode !== "unlock" || lockUi.bioBusy) return;
    promptBiometricUnlock();
  }

  function onLockBioClick() {
    if (!lockUi.open || lockUi.mode !== "unlock" || lockUi.bioBusy) return;
    refreshLockBiometric().then((ok) => { if (ok) promptBiometricUnlock(); });
  }

  function lockCooldownRemaining() {
    const g = readLockGuard();
    const rem = g.until ? g.until - Date.now() : 0;
    return rem > 0 ? rem : 0;
  }

  function lockKeyButtons() {
    const pad = $("appLockKeypad");
    return pad ? pad.querySelectorAll(".lock-key") : [];
  }

  function setLockKeysDisabled(disabled) {
    lockKeyButtons().forEach((k) => {
      if (k.dataset.key === "cancel" || k.dataset.key === "bio") return;
      k.disabled = !!disabled;
    });
  }

  function lockSubtitle() {
    if (lockUi.mode === "unlock") return "보석함이 잠겨 있습니다.";
    if (lockUi.step === "verify") return "현재 PIN을 입력해 주세요.";
    if (lockUi.step === "confirm") return "한 번 더 입력";
    return "비밀번호 4자리를 설정해 주세요";
  }

  function renderLockDots() {
    const wrap = $("lockDots");
    if (!wrap) return;
    wrap.querySelectorAll(".lock-dot").forEach((d, i) => d.classList.toggle("on", i < lockUi.buffer.length));
  }

  function setLockMsg(text, info) {
    const el = $("lockMsg");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("info", !!info);
  }

  function shakeLock() {
    const el = $("lockDots");
    if (!el) return;
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
  }

  function stopLockCooldownTicker() {
    if (lockUi.timer) { window.clearInterval(lockUi.timer); lockUi.timer = null; }
  }

  function startLockCooldownTicker() {
    if (lockUi.timer) return;
    lockUi.timer = window.setInterval(() => {
      if (!lockUi.open) { stopLockCooldownTicker(); return; }
      const rem = lockCooldownRemaining();
      if (rem <= 0) {
        stopLockCooldownTicker();
        clearLockGuard();
        setLockKeysDisabled(false);
        setLockMsg("PIN을 다시 입력해 주세요.", true);
        return;
      }
      setLockMsg(`잠시 후 다시 시도해 주세요 (${Math.ceil(rem / 1000)}초)`);
    }, 250);
  }

  function syncLockCooldownUi() {
    const rem = lockCooldownRemaining();
    setLockKeysDisabled(rem > 0);
    if (rem > 0) {
      setLockMsg(`잠시 후 다시 시도해 주세요 (${Math.ceil(rem / 1000)}초)`);
      startLockCooldownTicker();
    }
    return rem;
  }

  function openLockScreen(mode) {
    lockUi.open = true;
    lockUi.mode = (mode === "enable" || mode === "change" || mode === "disable") ? mode : "unlock";
    lockUi.step = lockUi.mode === "unlock" ? "unlock" : (lockUi.mode === "enable" ? "new" : "verify");
    lockUi.buffer = "";
    lockUi.firstPin = "";
    lockUi.busy = false;
    $("lockSub").textContent = lockSubtitle();
    $("btnLockForgot").classList.toggle("hidden", lockUi.mode !== "unlock");
    $("lockCancel").classList.toggle("lock-key-hidden", lockUi.mode === "unlock");
    $("lockCancel").disabled = false;
    $("lockDots").classList.remove("shake");
    $("appLockScreen").classList.remove("hidden");
    setLockMsg("");
    renderLockDots();
    stopLockCooldownTicker();
    syncLockCooldownUi();
    updateLockBioButton();
    if (lockUi.mode === "unlock") autoBiometricUnlock();
    return true;
  }

  function closeLockScreen() {
    stopLockCooldownTicker();
    lockUi.open = false;
    lockUi.buffer = "";
    lockUi.firstPin = "";
    lockUi.busy = false;
    setLockKeysDisabled(false);
    $("appLockScreen").classList.add("hidden");
    $("lockDots").classList.remove("shake");
    setLockMsg("");
    updateLockBioButton();
  }

  function lockPress(key) {
    if (!lockUi.open) return;
    if (key === "cancel") {
      if (lockUi.mode === "unlock") return;
      closeLockScreen();
      refreshAppLockUi();
      return;
    }
    if (lockCooldownRemaining() > 0) return;
    if (lockUi.busy) return;
    if (key === "back") {
      lockUi.buffer = lockUi.buffer.slice(0, -1);
      setLockMsg("");
      renderLockDots();
      return;
    }
    if (!/^[0-9]$/.test(key)) return;
    if (lockUi.buffer.length >= 4) return;
    lockUi.buffer += key;
    setLockMsg("");
    renderLockDots();
    if (lockUi.buffer.length === 4) submitLockPin(lockUi.buffer);
  }

  async function submitLockPin(pin) {
    lockUi.busy = true;
    try {
      if (lockUi.mode === "unlock" || lockUi.step === "verify") {
        if (!lockCryptoOk()) {
          lockUi.buffer = "";
          renderLockDots();
          setLockMsg("이 브라우저에서는 잠금을 확인할 수 없어요. PIN을 잊으셨다면 아래에서 초기화해 주세요.");
          return;
        }
        const ok = await verifyStoredPin(pin);
        lockUi.buffer = "";
        renderLockDots();
        if (ok) {
          clearLockGuard();
          if (lockUi.mode === "unlock") {
            closeLockScreen();
            refreshAppLockUi();
            return;
          }
          if (lockUi.mode === "disable") {
            clearLockRecord();
            clearLockGuard();
            closeLockScreen();
            refreshAppLockUi();
            showToast("앱 잠금을 껐어요.");
            return;
          }
          /* change → 새 PIN 입력 단계로 */
          lockUi.step = "new";
          lockUi.firstPin = "";
          $("lockSub").textContent = lockSubtitle();
          setLockMsg("");
          return;
        }
        await onLockVerifyFail();
        return;
      }
      if (lockUi.step === "new") {
        lockUi.firstPin = pin;
        lockUi.buffer = "";
        lockUi.step = "confirm";
        $("lockSub").textContent = lockSubtitle();
        setLockMsg("");
        renderLockDots();
        return;
      }
      if (lockUi.step === "confirm") {
        if (pin === lockUi.firstPin) {
          const doneMode = lockUi.mode;
          await saveLockRecord(pin);
          lockUi.firstPin = "";
          lockUi.buffer = "";
          closeLockScreen();
          refreshAppLockUi();
          showToast(doneMode === "change" ? "PIN을 변경했어요." : "앱 잠금을 켰어요.");
        } else {
          lockUi.firstPin = "";
          lockUi.buffer = "";
          lockUi.step = "new";
          $("lockSub").textContent = lockSubtitle();
          setLockMsg("PIN이 일치하지 않습니다. 처음부터 다시 입력해 주세요.");
          renderLockDots();
          shakeLock();
        }
        return;
      }
    } catch (e) {
      lockUi.buffer = "";
      lockUi.firstPin = "";
      renderLockDots();
      showToast(errorMessage(e));
    } finally {
      lockUi.busy = false;
    }
  }

  async function onLockVerifyFail() {
    const g = readLockGuard();
    g.fails = (Number(g.fails) || 0) + 1;
    if (g.fails >= LOCK_MAX_FAILS) {
      g.fails = 0;
      g.until = Date.now() + LOCK_COOLDOWN_MS;
      writeLockGuard(g);
      shakeLock();
      syncLockCooldownUi();
      return;
    }
    g.until = 0;
    writeLockGuard(g);
    shakeLock();
    setLockMsg("PIN이 올바르지 않습니다. 다시 입력해 주세요.");
  }

  function refreshAppLockUi() {
    const t = $("appLockToggle");
    if (!t) return;
    const on = lockEnabledFor(state.user);
    t.classList.toggle("on", on);
    t.setAttribute("aria-checked", on ? "true" : "false");
    const acts = $("appLockActions");
    if (acts) acts.hidden = !on;
  }

  function onAppLockToggle() {
    if (lockUi.open) return;
    if (lockEnabledFor(state.user)) {
      openLockScreen("disable");
      return;
    }
    if (!lockCryptoOk()) {
      askConfirm({
        title: "앱 잠금",
        body: "이 브라우저에서는 안전한 잠금(SHA-256)을 사용할 수 없어 앱 잠금을 켤 수 없어요. 브라우저를 최신 버전으로 업데이트해 주세요.",
        okLabel: "알겠어요",
        gold: true,
        onOk: async () => {}
      });
      return;
    }
    openLockScreen("enable");
  }

  function onAppLockChange() {
    if (lockUi.open || !lockEnabledFor(state.user)) return;
    if (!lockCryptoOk()) { showToast("이 브라우저에서는 안전한 잠금을 지원하지 않아요."); return; }
    openLockScreen("change");
  }

  function onLockForgot() {
    if (!lockUi.open) return;
    const cm = $("confirmModal");
    if (cm) cm.classList.add("above-lock");
    askConfirm({
      title: "PIN을 잊으셨나요?",
      body: "로그아웃 후 다시 로그인하면 잠금이 초기화됩니다.<br/><span style=\"color:var(--text-muted);\">보석함 데이터는 서버에 그대로 보존됩니다.</span>",
      okLabel: "로그아웃하고 초기화",
      gold: true,
      onOk: async () => {
        if (cm) cm.classList.remove("above-lock");
        clearLockRecord();
        clearLockGuard();
        closeLockScreen();
        await signOut();
        showToast("잠금을 초기화했어요. 다시 로그인해 주세요.");
      }
    });
  }

  function lockMarkFilePicker() {
    lockUi.pickerUntil = Date.now() + LOCK_PICKER_GRACE_MS;
  }

  function lockMarkFilePickerDone() {
    lockUi.pickerUntil = Date.now() + LOCK_PICKER_DONE_MS;
  }

  function lockMaybeOnReturn() {
    const now = Date.now();
    const hiddenFor = lockUi.hiddenAt ? (now - lockUi.hiddenAt) : 0;
    lockUi.hiddenAt = 0;
    if (!state.user) return;
    if (!lockEnabledFor(state.user)) return;
    if (lockUi.open) return;
    if (document.documentElement.classList.contains("app-lock-pending")) return;
    /* 사진 선택·촬영 피커를 쓰느라 잠깐 나갔다 돌아온 경우는 잠그지 않습니다(한 번만 건너뜁니다). */
    if (lockUi.pickerUntil) {
      const fromPicker = now < lockUi.pickerUntil;
      lockUi.pickerUntil = 0;
      if (fromPicker) return;
    }
    if (!hiddenFor || hiddenFor < LOCK_RESUME_GRACE_MS) return;
    openLockScreen("unlock");
  }

  function registerAppLockNative() {
    if (!isNative()) return;
    const App = plugin("App");
    if (!App || !App.addListener) return;
    try {
      App.addListener("appStateChange", (st) => {
        if (st && st.isActive === false) { lockUi.hiddenAt = Date.now(); return; }
        if (st && st.isActive) {
          if (lockUi.open && lockUi.mode === "unlock") {
            /* 잠금 화면을 띄워 둔 채 돌아오면 생체인증을 다시 한 번 띄웁니다.
               (생체인증 창을 열고 닫는 사이에 오는 복귀 이벤트는 건너뜁니다) */
            if (!lockUi.bioBusy && Date.now() - lockUi.bioPromptAt > LOCK_BIO_GRACE_MS) autoBiometricUnlock();
            lockUi.hiddenAt = 0;
            return;
          }
          lockMaybeOnReturn();
        }
      });
    } catch (e) {}
  }

  function bindAppLock() {
    const pad = $("appLockKeypad");
    if (pad) {
      pad.addEventListener("click", (e) => {
        const b = e.target && e.target.closest ? e.target.closest(".lock-key") : null;
        if (!b || b.disabled) return;
        if (b.dataset.key === "bio") { onLockBioClick(); return; }
        lockPress(b.dataset.key || "");
      });
    }
    if ($("btnLockForgot")) $("btnLockForgot").addEventListener("click", onLockForgot);
    if ($("appLockToggle")) $("appLockToggle").addEventListener("click", onAppLockToggle);
    if ($("btnAppLockChange")) $("btnAppLockChange").addEventListener("click", onAppLockChange);

    document.addEventListener("keydown", (e) => {
      if (!lockUi.open) return;
      if (e.key >= "0" && e.key <= "9") { e.preventDefault(); lockPress(e.key); }
      else if (e.key === "Backspace") { e.preventDefault(); lockPress("back"); }
      else if (e.key === "Escape" && lockUi.mode !== "unlock") { e.preventDefault(); lockPress("cancel"); }
    });

    /* 사진·서류 피커(<input type="file">)를 여는 순간을 표시해 두었다가 돌아왔을 때 잠금을 건너뜁니다. */
    document.addEventListener("click", (e) => {
      const t = e.target;
      if (t && t.tagName === "INPUT" && String(t.type).toLowerCase() === "file") lockMarkFilePicker();
    }, true);
    document.addEventListener("change", (e) => {
      const t = e.target;
      if (t && t.tagName === "INPUT" && String(t.type).toLowerCase() === "file") lockMarkFilePickerDone();
    }, true);
    document.addEventListener("cancel", (e) => {
      const t = e.target;
      if (t && t.tagName === "INPUT" && String(t.type).toLowerCase() === "file") lockMarkFilePickerDone();
    }, true);
  }

  /* ---------------------------------------------------------------- 초기화 */
  async function init() {
    if (initialised) return;
    initialised = true;

    $("appVersion").textContent = CFG.APP_VERSION || "0.1.0";

    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) {
      $("bootScreen").classList.add("hidden");
      $("setupScreen").classList.remove("hidden");
      return;
    }

    try {
      sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
        auth: {
          flowType: "pkce",
          detectSessionInUrl: false,
          persistSession: true,
          autoRefreshToken: true
        }
      });
    } catch (e) {
      $("bootScreen").classList.add("hidden");
      $("setupScreen").classList.remove("hidden");
      return;
    }

    bindUi();
    bindAppLock();
    countVisit();          /* 방문자 집계 — 로그인 전에도 한 번 셉니다 */
    registerDeepLink();
    registerAppLockNative();
    renderNewsBadge();
    refreshNotices();
    refreshPriceAlerts();

    const fromLink = await consumeAuthCallback(window.location.href);
    const { data } = await sb.auth.getSession();
    const session = data && data.session;

    if (state.user) {
      // 딥링크/리디렉션으로 이미 로그인 처리됨
    } else if (session) {
      await enterApp(session.user);
    } else if (!fromLink) {
      showAuth();
    }

    sb.auth.onAuthStateChange((event, sess) => {
      if (event === "SIGNED_OUT") {
        state.user = null;
        showAuth();
      } else if (event === "SIGNED_IN" && sess && sess.user && (!state.user || state.user.id !== sess.user.id)) {
        enterApp(sess.user);
      }
    });
  }

  function showAuth() {
    document.documentElement.classList.remove("app-lock-pending");
    if (lockUi.open) closeLockScreen();
    refreshAppLockUi();
    $("bootScreen").classList.add("hidden");
    $("setupScreen").classList.add("hidden");
    $("appShell").classList.add("hidden");
    $("authScreen").classList.remove("hidden");
  }

  async function enterApp(user) {
    state.user = user;
    restoreJbPlacesFromUser(user);     /* 기기에 배치가 없으면 계정에서 복원 */
    $("bootScreen").classList.add("hidden");
    $("setupScreen").classList.add("hidden");
    $("authScreen").classList.add("hidden");
    /* 앱 잠금(디지털 금고) — 본 화면을 꺼내기 전에 잠금 화면을 먼저 덮어 한 프레임도 내보이지 않습니다. */
    if (lockEnabledFor(user)) openLockScreen("unlock");
    document.documentElement.classList.remove("app-lock-pending");
    $("appShell").classList.remove("hidden");
    renderAccount();
    refreshAppLockUi();
    // 공통 정가 DB → 내 보석함 가격 동기화 → 관리자 여부 확인
    await loadCatalogFromDb();
    await loadAll();
    const synced = await syncCatalogPrices();
    if (synced) await loadAll();
    await refreshAdminState();
    await checkWishlistPriceSupport();
    renderAll();
    startPush();   /* 🔔 안드로이드 앱: 알림 권한 → FCM 토큰을 내 계정에 적기 (웹은 지나갑니다) */
    if (synced) showToast(`공식 정가 ${synced}건을 최신 값으로 맞췄어요.`);
  }

  /* ------------------------------------------------------------------ 인증 */
  async function signInWithGoogle() {
    const btn = $("btnGoogleLogin");
    const errEl = $("authError");
    errEl.classList.add("hidden");
    btn.disabled = true;
    btn.style.opacity = "0.7";
    try {
      const { data, error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: authRedirectUrl(),
          skipBrowserRedirect: true,
          queryParams: { prompt: "select_account" }
        }
      });
      if (error) throw error;
      if (!data || !data.url) throw new Error("로그인 주소를 받지 못했어요.");

      const Browser = plugin("Browser");
      if (isNative() && Browser) {
        await Browser.open({ url: data.url, presentationStyle: "popover" });
      } else {
        window.location.href = data.url;
      }
    } catch (e) {
      errEl.textContent = errorMessage(e);
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.style.opacity = "";
    }
  }

  function registerDeepLink() {
    const App = plugin("App");
    if (!App || !App.addListener) return;

    // 앱이 딥링크로 "처음" 열린 경우: 이벤트를 놓칠 수 있어 시작 주소를 한 번 확인합니다.
    if (App.getLaunchUrl) {
      App.getLaunchUrl().then((res) => {
        if (res && res.url) consumeAuthCallback(res.url);
      }).catch(() => {});
    }

    App.addListener("appUrlOpen", async (ev) => {
      const url = ev && ev.url;
      if (!url) return;
      const ok = await consumeAuthCallback(url);
      if (ok) {
        const Browser = plugin("Browser");
        if (Browser && Browser.close) { try { await Browser.close(); } catch (e) {} }
      }
    });
  }

  /** 로그인 결과(code)를 세션으로 교환합니다. 이미 처리했으면 false. */
  async function consumeAuthCallback(rawUrl) {
    if (!rawUrl || !sb) return false;
    let code = null, errDesc = null;
    try {
      const u = new URL(rawUrl);
      code = u.searchParams.get("code");
      errDesc = u.searchParams.get("error_description") || u.searchParams.get("error");
      if (!code && u.hash) {
        const hp = new URLSearchParams(u.hash.replace(/^#/, ""));
        code = hp.get("code");
        if (!hp.get("access_token")) code = code || null;
      }
    } catch (e) {
      return false;
    }

    if (errDesc) {
      const errEl = $("authError");
      if (errEl) {
        errEl.textContent = "로그인하지 못했어요. " + decodeURIComponent(errDesc);
        errEl.classList.remove("hidden");
      }
      return false;
    }
    if (!code) return false;

    try {
      const { data, error } = await sb.auth.exchangeCodeForSession(code);
      if (error) throw error;
      if (isNative() && window.location.protocol !== "http" && window.location.protocol !== "https") {
        // 딥링크로 돌아온 경우: 앱 화면으로 복귀
      }
      if (window.location.search.includes("code=")) {
        window.history.replaceState({}, "", window.location.pathname);
      }
      if (data && data.session && data.session.user) {
        await enterApp(data.session.user);
        showToast("로그인했어요.");
        return true;
      }
      return true;
    } catch (e) {
      const errEl = $("authError");
      if (errEl) {
        errEl.textContent = errorMessage(e);
        errEl.classList.remove("hidden");
      }
      showAuth();
      return false;
    }
  }

  async function signOut() {
    await clearPushToken();          /* 이 기기의 알림 토큰을 내 계정에서 떼어 냅니다 */
    try { await sb.auth.signOut(); } catch (e) {}
    state.user = null;
    state.profile = null;
    state.items = [];
    state.wishlist = [];
    state.docs = [];
    state.history = [];
    state.urls = {};
    showAuth();
  }

  /* ---------------------------------------------------------------- 데이터 */
  async function loadAll() {
    if (!state.user) return;
    state.loading = true;
    try {
      const uid = state.user.id;
      const [itemsRes, wishRes, docsRes, histRes, profileRes] = await Promise.all([
        sb.from("items").select("*").order("purchase_date", { ascending: false }).order("created_at", { ascending: false }),
        sb.from("wishlist").select("*").order("created_at", { ascending: false }),
        sb.from("item_documents").select("*").order("created_at", { ascending: true }),
        sb.from("price_history").select("*").order("recorded_on", { ascending: true }).order("created_at", { ascending: true }),
        sb.from("profiles").select("*").eq("id", uid).maybeSingle()
      ]);

      const firstError = [itemsRes, wishRes, docsRes, histRes, profileRes].find((r) => r.error);
      if (firstError) throw firstError.error;

      state.items = itemsRes.data || [];
      state.wishlist = wishRes.data || [];
      state.docs = docsRes.data || [];
      state.history = histRes.data || [];

      if (profileRes.data) {
        state.profile = profileRes.data;
      } else {
        const nick = (state.user.user_metadata && (state.user.user_metadata.full_name || state.user.user_metadata.name)) || "";
        const { data: created } = await sb.from("profiles")
          .upsert({ id: uid, nickname: nick || "워티크 사용자" }, { onConflict: "id" })
          .select().maybeSingle();
        state.profile = created || { id: uid, nickname: nick };
      }

      await refreshSignedUrls();
      await refreshCutoutUrls();
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      state.loading = false;
    }
  }

  /* 사진 값은 두 가지 형태일 수 있습니다.
     · Storage 경로  : {user_id}/items/{id}/cover.jpg  → 1시간 서명 URL 로 변환해서 표시
     · 바로 쓰는 주소 : data:image/jpeg;base64,... / https://...  → 그대로 표시
     (실물 사진을 Storage 없이 DB 컬럼에 담은 경우가 두 번째입니다) */
  function isDirectPhotoSrc(path) {
    return typeof path === "string" && /^(data:image\/|https?:\/\/|blob:)/i.test(path);
  }

  async function refreshSignedUrls(extraPaths) {
    const paths = new Set();
    const add = (p) => {
      if (p && !isDirectPhotoSrc(p)) paths.add(p);
    };
    (extraPaths || []).forEach(add);
    state.items.forEach((i) => add(i.photo_path));
    state.wishlist.forEach((w) => add(w.photo_path));
    state.docs.forEach((d) => add(d.file_path));

    const missing = [...paths].filter((p) => !state.urls[p]);
    for (let i = 0; i < missing.length; i += 50) {
      const chunk = missing.slice(i, i + 50);
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(chunk, 3600);
      if (error) continue;
      (data || []).forEach((d) => {
        if (d && d.signedUrl) state.urls[d.path] = d.signedUrl;
      });
    }
  }

  function photoUrl(path) {
    if (!path) return "";
    if (isDirectPhotoSrc(path)) return path;
    return state.urls[path] || "";
  }

  /* ---------------------------------------------- AI 누끼(cutout) 저장 위치
     한 제품당 한 장: {user_id}/items/{item_id}/cutout.png
     · 처음 한 번만 AI 로 만들고 Storage 에 저장하므로, 다시 열어도 과금이 없습니다.
     · 사진을 바꾸면 지우고 새로 만듭니다. */
  function cutoutPath(itemId) {
    if (!state.user || !itemId) return "";
    return `${state.user.id}/items/${itemId}/cutout.png`;
  }

  function cutoutUrlFor(item) {
    if (!item || !item.id || !item.photo_path) return "";
    /* 사진을 바꾼 직후(새 누끼를 아직 저장하지 못한 상태)에는 저장된 옛 누끼를 쓰지 않습니다. */
    if (isCutStale(item.id)) return "";
    return state.cutouts[cutoutPath(item.id)] || "";
  }

  /* 저장된 누끼가 있는지만 확인합니다(없는 경로는 "" 로 표시). */
  async function refreshCutoutUrls() {
    const wanted = (state.items || [])
      .filter((it) => it.photo_path)
      .map((it) => cutoutPath(it.id))
      .filter(Boolean);
    if (!wanted.length) return;
    const missing = wanted.filter((p) => !(p in state.cutouts));
    for (let i = 0; i < missing.length; i += 50) {
      const chunk = missing.slice(i, i + 50);
      try {
        const { data } = await sb.storage.from(BUCKET).createSignedUrls(chunk, 3600);
        (data || []).forEach((d) => {
          if (d && d.path) state.cutouts[d.path] = d.signedUrl || "";
        });
      } catch (e) {
        /* Storage 가 응답하지 않아도 앱은 계속 — 누끼 없이 사진으로 보여 줍니다. */
      }
      chunk.forEach((p) => { if (!(p in state.cutouts)) state.cutouts[p] = ""; });
    }
  }

  /* ---------------------------------------------------------------- 이미지 */
  function compressImage(file, maxSide, cb) {
    const reader = new FileReader();
    reader.onerror = () => cb(null);
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => cb(null);
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w >= h) { h = Math.round((h * maxSide) / w); w = maxSide; }
          else { w = Math.round((w * maxSide) / h); h = maxSide; }
        }
        try {
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          cb(canvas.toDataURL("image/jpeg", 0.8));
        } catch (err) {
          cb(null);
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(",");
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
    const bin = atob(parts[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  async function uploadFile(path, blobOrFile, contentType) {
    const { error } = await sb.storage.from(BUCKET).upload(path, blobOrFile, {
      contentType: contentType || (blobOrFile && blobOrFile.type) || "application/octet-stream",
      upsert: true,
      /* 같은 경로(cover.jpg · cutout.png)를 덮어쓸 때 CDN·브라우저가 옛 이미지를
         돌려주지 않도록 캐시하지 않습니다. */
      cacheControl: "0"
    });
    if (error) throw error;
    delete state.urls[path];
  }

  /* 경로를 Storage 에서 지웁니다. 실제로 지워졌는지(오류 여부)를 돌려줍니다 —
     supabase remove() 는 실패해도 throw 하지 않고 { error } 를 돌려주므로 확인이 필요합니다. */
  async function removePaths(paths) {
    const list = (paths || []).filter((p) => p && !isDirectPhotoSrc(p));
    if (!list.length) return true;
    let ok = true;
    try {
      const { error } = await sb.storage.from(BUCKET).remove(list);
      if (error) { ok = false; console.warn("storage remove failed", error); }
    } catch (e) { ok = false; console.warn("storage remove failed", e); }
    list.forEach((p) => {
      delete state.urls[p];
      delete state.cutouts[p];
      cutCache.delete(p);
    });
    return ok;
  }

  /* ---------------------------------------------------------------- 렌더링 */
  function renderAll() {
    if (state.user) renderAccount();
    renderOverview();
    renderVault();
    renderWishlist();
    renderSettings();
    renderNewsBadge();
    renderPriceAlertBanner();
  }

  function renderAccount() {
    const u = state.user || {};
    const meta = u.user_metadata || {};
    const name = (state.profile && state.profile.nickname) || meta.full_name || meta.name || "워티크 사용자";
    $("accountName").textContent = name;
    $("accountEmail").textContent = u.email || "";
    const av = $("accountAvatar");
    if (meta.avatar_url) {
      av.innerHTML = `<img src="${esc(meta.avatar_url)}" alt="" referrerpolicy="no-referrer"/>`;
    } else {
      av.textContent = String(name).trim().charAt(0) || "W";
    }
  }

  function renderOverview() {
    const items = state.items;
    let totalPurchase = 0;
    let totalCurrent = 0;
    let unconfirmed = 0;
    let confirmedPurchase = 0;

    items.forEach((it) => {
      const p = Number(it.purchase_price || 0);
      totalPurchase += p;
      if (it.current_price !== null && it.current_price !== undefined) {
        totalCurrent += Number(it.current_price);
        confirmedPurchase += p;
      } else {
        totalCurrent += p;
        unconfirmed += 1;
      }
    });

    const heroCard = $("heroCard");
    if (heroCard) heroCard.hidden = !items.length; /* 보석함이 비어 있으면 감정서도 접어 둡니다 */
    $("heroBasisLabel").textContent = "현재 공식 정가 합계";
    const basisNote = $("heroBasisNote");
    if (basisNote) {
      basisNote.hidden = unconfirmed === 0;
      basisNote.textContent = unconfirmed > 0 ? `정가 미확인 ${unconfirmed}점은 구매가 기준` : "";
    }
    renderHeroTotal(totalCurrent);

    const diff = totalCurrent - totalPurchase;
    const base = totalPurchase > 0 ? totalPurchase : 0;
    const pct = base > 0 ? ((diff / base) * 100).toFixed(1) : "0.0";
    const heroDiff = $("heroDiff");
    /* 주식창 같은 빨강/파랑 등락 배지 대신, 감정서에 적히는 한 줄로 적습니다. */
    if (!items.length) {
      heroDiff.className = "ap-diff";
      heroDiff.innerHTML = `<span class="ap-diff-label">등록된 제품이 없습니다</span>`;
    } else if (diff === 0) {
      heroDiff.className = "ap-diff num";
      heroDiff.innerHTML = `<span class="ap-diff-label">취득 대비</span><span class="ap-diff-value">변동 없음</span>`;
    } else {
      const sign = diff > 0 ? "+" : "−";
      heroDiff.className = "ap-diff num";
      heroDiff.innerHTML = `<span class="ap-diff-label">취득 대비</span>` +
        `<span class="ap-diff-value">${withUnits(`${sign}${esc(Math.abs(diff).toLocaleString("ko-KR"))}원 · ${sign}${String(pct).replace("-", "")}%`)}</span>`;
    }

    $("metricPurchase").innerHTML = withUnits(esc(fmtKRW(totalPurchase)));
    $("metricCount").innerHTML = withUnits(`${esc(String(items.length))}점`);

    renderOverviewHighlights();
  }

  function itemReturn(it) {
    const pur = Number(it.purchase_price || 0);
    const cur = it.current_price;
    if (cur == null || pur <= 0) return { diff: null, pct: null, cls: "flat", html: `<span class="flat">0.0%</span>` };
    const diff = Number(cur) - pur;
    const pct = ((diff / pur) * 100).toFixed(1);
    let html = `<span class="flat num">0.0%</span>`;
    let cls = "flat";
    if (diff > 0) { cls = "up"; html = `<span class="up num">+${pct}% (${esc(fmtSignedKRW(diff))})</span>`; }
    else if (diff < 0) { cls = "down"; html = `<span class="down num">${pct}% (${esc(fmtSignedKRW(diff))})</span>`; }
    return { diff, pct, cls, html: withUnits(html) };
  }

  function itemThumbHtml(it) {
    const url = photoUrl(it.photo_path);
    if (url) return `<img src="${esc(url)}" alt="${esc(it.name)}"/>`;
    return `<span>${esc(brandMonogram(it.brand))}</span>`;
  }

  function buildItemCardHtml(it) {
    const ret = itemReturn(it);
    const memo = it.memo ? String(it.memo).replace(/#/g, "").trim() : "";
    return `
      <div class="item-card" data-open-item="${esc(it.id)}" role="button" tabindex="0">
        <div class="item-top-row">
          <div class="item-thumb">${itemThumbHtml(it)}</div>
          <div class="item-main">
            <div class="item-brand">${esc(it.brand)}</div>
            <div class="item-name">${esc(it.name)}</div>
            ${it.spec ? `<div class="item-sub">${esc(it.spec)}</div>` : ""}
            ${memo ? `<div class="item-sub" style="color:var(--text-muted); font-size:11px; margin-top:2px;">${esc(memo)}</div>` : ""}
          </div>
        </div>
        <div class="item-bottom-row">
          <div class="item-purchase-fixed num">구매 <strong>${withUnits(esc(fmtKRW(it.purchase_price)))}</strong></div>
          <div class="item-right">
            <span class="item-price num">${withUnits(esc(fmtKRW(it.current_price != null ? it.current_price : it.purchase_price)))}</span>
            <span class="item-return">${ret.html}</span>
          </div>
        </div>
      </div>
    `;
  }

  function sortByReturnDesc(arr) {
    return [...arr].sort((a, b) => {
      const ra = a.current_price != null && a.purchase_price > 0 ? (a.current_price - a.purchase_price) / a.purchase_price : -999;
      const rb = b.current_price != null && b.purchase_price > 0 ? (b.current_price - b.purchase_price) / b.purchase_price : -999;
      return rb - ra;
    });
  }

  function renderOverviewHighlights() {
    const items = sortByReturnDesc(state.items);
    const topWrap = $("overviewTopList");
    const brandWrap = $("overviewBrandSummary");
    /* TOP 3·보랜드벌 합계는 통합 탭에서 빼되었습니다. */
    if (!topWrap || !brandWrap) return;

    if (!items.length) {
      topWrap.innerHTML = `<div class="empty-state" style="padding:18px 10px;">
        <div class="empty-desc">제품을 등록하면 가장 많이 오른 TOP 3가 표시됩니다.</div>
        <button class="btn btn-gold btn-sm" data-goto="add">첫 제품 등록하기</button>
      </div>`;
      brandWrap.innerHTML = `<div class="card-sub">등록된 브랜드가 없습니다.</div>`;
      return;
    }

    topWrap.innerHTML = items.slice(0, 3).map(buildItemCardHtml).join("");

    const byBrand = {};
    items.forEach((it) => {
      const b = it.brand || "기타";
      if (!byBrand[b]) byBrand[b] = { brand: b, count: 0, purchase: 0, current: 0 };
      byBrand[b].count += 1;
      const p = Number(it.purchase_price || 0);
      const c = it.current_price != null ? Number(it.current_price) : p;
      byBrand[b].purchase += p;
      byBrand[b].current += c;
    });

    const rows = Object.values(byBrand).sort((a, b) => b.current - a.current);
    brandWrap.innerHTML = rows.map((row) => {
      const diff = row.current - row.purchase;
      const pct = row.purchase > 0 ? ((diff / row.purchase) * 100).toFixed(1) : "0.0";
      const pctHtml = diff > 0
        ? `<span class="up num">+${pct}%</span>`
        : (diff < 0 ? `<span class="down num">${pct}%</span>` : `<span class="flat num">0.0%</span>`);
      return `
        <div class="switch-row" style="cursor:pointer;" data-filter-brand="${esc(row.brand)}" role="button" tabindex="0">
          <div>
            <strong>${esc(row.brand)}</strong>
            <span class="card-sub" style="margin-left:6px;">${withUnits(`${row.count}점`)}</span>
          </div>
          <div style="text-align:right;">
            <div class="num" style="font-size:14px;">${withUnits(esc(fmtKRW(row.current)))}</div>
            <div style="font-size:12px; font-weight:300;">${pctHtml}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  /* ---------------------------------------------------- 실크 보석함 화보
     승인 시안(downloads/silk-cutout-mockup.png) 그대로 — 샴페인 실크 위에
     내 보석이 놓인 한 장의 화보입니다. 사진이 있는 제품은 브라우저에서
     누끼를 따서(모서리의 밝은 단색 배경을 투명하게) 자연스러운 그림자와 함께
     얹고, 사진이 없는 제품은 얇은 샴페인 골드 메달리온으로 조화롭게 놓습니다.
     칸막이는 없고, 제품을 누르면 기존 상세 모달(openItemDetail)이 열립니다. */

  const CUT_MAX = 520;                  /* 누끼를 딸 사진의 최대 변(px) */
  const AI_CUT_MAX = 900;               /* AI 가 만든 흰 배경 컷을 투명화할 때의 최대 변(px) */
  const AI_CUT_BUDGET = 15;             /* 한 번 앱을 열 때 새로 만들 AI 누끼의 최대 수 (과금 보호) */
  const cutCache = new Map();           /* 사진 주소 → { src, ratio } | null */
  const cutJobs = new Map();

  /* 사진 교체 후 새 누끼가 실제로 저장되기 전까지는 스스로 표시를 남깁니다.
     Storage 의 cutout.png 삭제·덮어쓰기가 일시적으로 실패하거나 CDN 에 이전 이미지가
     잠시 남아도, 다음에 앱을 열 때 옛 누끼를 보여 주지 않고 새 사진으로 다시 만듭니다. */
  const CUT_STALE_KEY = "worthique_cutout_stale_v1";
  let cutStale = (() => {
    try {
      const raw = localStorage.getItem(CUT_STALE_KEY);
      const o = raw ? JSON.parse(raw) : null;
      return o && typeof o === "object" ? o : {};
    } catch (e) { return {}; }
  })();
  function persistCutStale() {
    try {
      if (Object.keys(cutStale).length) localStorage.setItem(CUT_STALE_KEY, JSON.stringify(cutStale));
      else localStorage.removeItem(CUT_STALE_KEY);
    } catch (e) { /* 저장소를 못 써도 이번 화면은 그대로 */ }
  }
  function markCutStale(itemId) {
    if (!itemId) return;
    cutStale[String(itemId)] = Date.now();
    persistCutStale();
  }
  function clearCutStale(itemId) {
    const k = String(itemId);
    if (k in cutStale) { delete cutStale[k]; persistCutStale(); }
  }
  function isCutStale(itemId) {
    return !!itemId && (String(itemId) in cutStale);
  }
  const cutGen = new Map();             /* item.id → 사진 교체 세대 (진행 중이던 옛 누끼 결과 무효화) */

  function seededRandom(seed) {
    let a = seed >>> 0;
    return function next() {
      a += 0x6D2B79F5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(str) {
    let h = 2166136261;
    const s = String(str || "");
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function loadPhoto(url) {
    return new Promise((resolve, reject) => {
      const start = (cors) => {
        const im = new Image();
        if (cors) im.crossOrigin = "anonymous";
        im.decoding = "async";
        im.onload = () => resolve(im);
        im.onerror = () => (cors ? start(false) : reject(new Error("photo load failed")));
        im.src = url;
      };
      start(true);
    });
  }

  /* 사진 한 장에서 '이어진 단색 배경'만 투명하게 지웁니다.
     모서리 네 곳의 색이 비슷할 때만 배경으로 인정하고(복잡한 배경은 손대지 않음),
     테두리에서 플러드필로 이어진 영역만 지워 제품 안쪽의 흰 부분은 남깁니다.
     경계는 부드럽게 페더링하고, 배경색(흰색이든 크로마키 초록이든)이 섞인 테두리는
     역으로 풀어 냅니다(un-premultiply) — 실크 위에 얹었을 때 배경색 테두리가 남지 않도록. */
  /* 이미 투명한 누끼의 테두리(헤일로) 다듬기.
     · bgs 를 넘기면(키잉에 쓴 배경색 배열): 그 배경색과 거리가 가까운 테두리 픽셀만 지웁니다.
       크로마키 초록이면 번진 초록(G)을 R·B 쪽으로 당겨(green spill 제거) 없앱니다.
       밝은 흰 가방·크림 캔버스처럼 '밝다'는 이유만으로 제품 테두리가 깎이지 않습니다.
     · bgs 없이 부르면(이미 투명한 옛 누끼 PNG 를 다듬는 경로): 예전 그대로
       '밝고 색기 없는' 테두리 픽셀을 지웁니다 — 예전 저장분이 깨지지 않게.
     흰 가방·진주처럼 안쪽의 흰색은 그대로 남습니다. */
  function defringeFrame(d, w, h, bgs) {
    const total = w * h;
    const keyed = !!(bgs && bgs.length);
    /* 크로마키 초록은 제품 색과 거리가 멀어 지우는 반경을 넉넉히 잡아도 제품을 먹지 않습니다. */
    const chroma = keyed && bgs.some((c) => c[1] > 140 && c[1] - Math.max(c[0], c[2]) > 74);
    const killDist = chroma ? 96 : 26;   /* 배경색과 이만큼 가까운 테두리 = 배경이 남은 픽셀 */
    const spill = chroma ? 1 : 0;        /* 초록이 번진 만큼 G 를 R·B 쪽으로 당기는 세기(1px 은 완전히) */
    /* 테두리에서 안쪽으로 — 1~2px 100%, 3px 98%, 4px 92%, 5px 85%, 6px 75%.
       얇은 금줄 끊김에 밴 크로마키 초록이 2~3px 안쪽까지 남던 것을 확실히 걷어 냅니다. */
    const SPILL_DEPTH = [1, 1, 0.98, 0.92, 0.85, 0.75];
    /* 크로마키 키잉은 6px, 이미 저장된 누끼(refineCut)는 경계 4px 안쪽까지만 봅니다. */
    const MAX_DEPTH = chroma ? 6 : 4;
    const a0 = new Uint8Array(total);
    for (let p = 0; p < total; p += 1) a0[p] = d[p * 4 + 3];

    /* 투명한 곳에서 안쪽으로 몇 픽셀인지(depth). Gemini 가 그린 초록 번짐은 2~4px 깊이까지 남습니다.
       저장된 누끼(비크로마키 경로)에서도 투명 경계 4px 안쪽의 초록 번짐을 걷어 내는 데 씁니다. */
    const depth = new Uint8Array(total).fill(255);      /* 255 = 아직 모름, 0 = 투명 */
    {
      const queue = new Int32Array(total);
      let qs = 0, qe = 0;
      for (let p = 0; p < total; p += 1) if (!a0[p]) { depth[p] = 0; queue[qe++] = p; }
      while (qs < qe) {
        const p = queue[qs++];
        const dd = depth[p];
        if (dd >= MAX_DEPTH) continue;
        const x = p % w, y = (p - x) / w;
        if (x > 0 && depth[p - 1] === 255) { depth[p - 1] = dd + 1; queue[qe++] = p - 1; }
        if (x < w - 1 && depth[p + 1] === 255) { depth[p + 1] = dd + 1; queue[qe++] = p + 1; }
        if (y > 0 && depth[p - w] === 255) { depth[p - w] = dd + 1; queue[qe++] = p - w; }
        if (y < h - 1 && depth[p + w] === 255) { depth[p + w] = dd + 1; queue[qe++] = p + w; }
      }
    }

    const kill = new Uint8Array(total);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = y * w + x;
        if (!a0[p]) continue;
        const i = p * 4;
        if (keyed) {
          const dd = depth[p];
          /* 키잉한 배경색에 아직 가까운 바깥 테두리만 지웁니다 — 밝기를 기준으로 지우지 않습니다. */
          if (dd === 1) {
            let near = false;
            for (let k = 0; k < bgs.length && !near; k += 1) {
              const dr = d[i] - bgs[k][0], dg = d[i + 1] - bgs[k][1], db = d[i + 2] - bgs[k][2];
              if (dr * dr + dg * dg + db * db < killDist * killDist) near = true;
            }
            if (near) { kill[p] = 1; continue; }
          }
          const mx = Math.max(d[i], d[i + 2]);
          /* 경계 2px 안쪽의 순수 크로마키 초록 점은 통째로 지웁니다(끊김 위에 남은 초록 방울). */
          if (chroma && dd >= 1 && dd <= 2 && d[i + 1] > 140 && d[i + 1] - mx > 55) { kill[p] = 1; continue; }
          if (spill && dd >= 1 && dd <= 6) {            /* 초록 번짐(green spill) 걷어 내기 */
            const str = spill * SPILL_DEPTH[dd - 1];
            if (d[i + 1] > mx) d[i + 1] = Math.round(mx + (d[i + 1] - mx) * (1 - str));
          }
          if (a0[p] < 150) d[i + 3] = Math.round(a0[p] * 0.82);
        } else {
          /* 이미 저장된 누끼의 초록 번짐 — 투명 경계 4px 안쪽만 다듬습니다.
             에메랄드·말라카이트·초록 가방처럼 넓은 정상 초록 제품 색은 그대로 둡니다. */
          const dd = depth[p];
          if (dd >= 1 && dd <= 4) {
            const mx = Math.max(d[i], d[i + 2]);
            const g = d[i + 1];
            if (g > 130 && g - mx > 60) { kill[p] = 1; continue; }          /* 순수 크로마키 초록 덩어리 */
            if (g - mx > 10) d[i + 1] = mx;                                    /* 초록 번짐 → R·B 중 큰 쪽까지 */
          }
          let edge = false;
          for (let dy = -1; dy <= 1 && !edge; dy += 1) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx += 1) {
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              if (!a0[yy * w + xx]) { edge = true; break; }
            }
          }
          if (!edge) continue;
          const mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const sat = Math.max(d[i], d[i + 1], d[i + 2]) - mn;
          if (mn > 172 && sat < 26) kill[p] = 1;          /* 흰 배경이 남은 테두리 */
          else if (a0[p] < 150) d[i + 3] = Math.round(a0[p] * 0.82);
        }
      }
    }
    /* 지운 픽셀에 닿은 반투명 픽셀도 한 번 더 — 1~1.5px 부드러운 침식 */
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = y * w + x;
        if (!kill[p]) continue;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (kill[q]) continue;
            const qi = q * 4;
            if (d[qi + 3] > 0 && d[qi + 3] < 210) d[qi + 3] = Math.round(d[qi + 3] * 0.72);
          }
        }
      }
    }
    /* 크기를 가리지 않는 순수 형광 크로마키 초록(#00FF00) 제거 — 키잉·저장 누끼 양쪽 공용.
       사슬·장식 사이에 완전히 갇힌 초록 구멍은 바깥 투명 경계와 닿지 않아 depth BFS 에도,
       700px 상한의 pocket 탐색에도 걸리지 않습니다(다미아니 목걸이 체인 안쪽 구멍).
       · AI 크로마키(keyed && chroma): G≥150, G−max(R,B)≥75, 초록 우위가 G의 45% 이상이면
         크기와 상관없이 전역으로 지웁니다 — 배경이 #00FF00 임을 알고 있으므로 안전합니다.
       · 저장된 누끼(!keyed): 더 엄격한 조건(≥155 / ≥80 / ≥48%)만 전역 제거해
         에메랄드·말라카이트·초록 가죽(RGB 30,160,90 → G−max=70, 70/160=43.75%)은 보존합니다. */
    const globalKill = new Uint8Array(total);
    for (let p = 0; p < total; p += 1) {
      if (!a0[p] || kill[p]) continue;
      const i = p * 4;
      const g = d[i + 1];
      const mx = Math.max(d[i], d[i + 2]);
      const ex = g - mx;
      if (keyed) {
        if (chroma && g >= 150 && ex >= 75 && ex >= g * 0.45) { kill[p] = 1; globalKill[p] = 1; }
      } else if (g >= 155 && ex >= 80 && ex >= g * 0.48) {
        kill[p] = 1; globalKill[p] = 1;
      }
    }
    /* 방금 지운 구멍의 주변 1~3px — 초록 번짐은 G를 max(R,B)로 당기고,
       아직 형광 초록이 반투명하게 남은 테두리 픽셀은 투명하게 지웁니다. */
    {
      let front = globalKill;
      for (let pass = 0; pass < 3; pass += 1) {
        const nextFront = new Uint8Array(total);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            if (!a0[p] || kill[p]) continue;
            let near = false;
            for (let dy = -1; dy <= 1 && !near; dy += 1) {
              const yy = y + dy;
              if (yy < 0 || yy >= h) continue;
              for (let dx = -1; dx <= 1; dx += 1) {
                const xx = x + dx;
                if (xx < 0 || xx >= w) continue;
                if (front[yy * w + xx]) { near = true; break; }
              }
            }
            if (!near) continue;
            nextFront[p] = 1;
            const i = p * 4;
            const g = d[i + 1];
            const mx = Math.max(d[i], d[i + 2]);
            const ex = g - mx;
            if (ex <= 5) continue;
            if (a0[p] < 250 && g >= 120 && ex > 50) { kill[p] = 1; continue; }
            d[i + 1] = mx;
          }
        }
        front = nextFront;
      }
    }
    /* 저장된 누끼(비크로마키 경로) — 경계와 떨어진 크로마키 초록 잔재를 찾아 지웁니다.
       사슬·장식 사이에 갇힌 초록 구멍은 투명 경계와 닿지 않아 위의 depth(4px) 처리로는
       닿지 않습니다(사용자 다미아니 목걸이 줄 위 초록 덩어리).
       · 작은 점(80px 이하): 크로마키 초록(G>130, G-max(R,B)>60)이면 지웁니다.
       · 더 큰 덩어리(700px 이하): G 가 R·B 보다 확실히 높은 '순수 크로마키 초록'
         (G≥140, G-max(R,B)≥85, 초록 우위가 G 의 45% 이상)일 때만 지웁니다.
       · 에메랄드·말라카이트 같은 진짜 초록 제품은 면적이 크고 색이 부드러워 그대로 남습니다. */
    if (!keyed) {
      const POCKET_DOT_MAX = 80;
      const POCKET_MAX = 700;
      const mark = new Uint8Array(total);
      const stack = new Int32Array(total);
      const comp = new Int32Array(POCKET_MAX + 1);
      const pocketKill = new Uint8Array(total);
      const isChromaGreen = (q) => {
        const qi = q * 4;
        const g = d[qi + 1];
        return g > 130 && g - Math.max(d[qi], d[qi + 2]) > 60;
      };
      for (let p0 = 0; p0 < total; p0 += 1) {
        if (kill[p0] || !a0[p0] || mark[p0] || !isChromaGreen(p0)) continue;
        let sp = 0, cnt = 0, big = false, maxEx = 0, maxG = 0;
        stack[sp++] = p0; mark[p0] = 1;
        while (sp > 0) {
          const q = stack[--sp];
          if (cnt > POCKET_MAX) { big = true; break; }
          comp[cnt++] = q;
          const qg = d[q * 4 + 1];
          const qex = qg - Math.max(d[q * 4], d[q * 4 + 2]);
          if (qex > maxEx) maxEx = qex;
          if (qg > maxG) maxG = qg;
          const qx = q % w, qy = (q - qx) / w;
          for (let dy = -1; dy <= 1; dy += 1) {
            const yy = qy + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx += 1) {
              const xx = qx + dx;
              if (xx < 0 || xx >= w) continue;
              const qq = yy * w + xx;
              if (mark[qq] || kill[qq] || !a0[qq] || !isChromaGreen(qq)) continue;
              mark[qq] = 1; stack[sp++] = qq;
            }
          }
        }
        const keyGreen = maxG >= 140 && maxEx >= 85 && maxEx * 100 >= maxG * 45;
        if (!big && (cnt <= POCKET_DOT_MAX || (cnt <= POCKET_MAX && keyGreen))) {
          for (let k = 0; k < cnt; k += 1) { pocketKill[comp[k]] = 1; kill[comp[k]] = 1; }
        }
      }
      /* 지운 초록 덩어리에 닿은 초록기 픽셀을 두 칸까지 — 초록 테두리 없이 매끈하게.
         초록이 많이 남은 픽셀은 지우고, 옅은 초록기만 G → max(R,B) 로 중화합니다. */
      const frontier = new Uint8Array(total);
      for (let pass = 0; pass < 2; pass += 1) {
        const nextKill = [];
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            if (!a0[p] || kill[p]) continue;
            let near = false;
            for (let dy = -1; dy <= 1 && !near; dy += 1) {
              const yy = y + dy;
              if (yy < 0 || yy >= h) continue;
              for (let dx = -1; dx <= 1; dx += 1) {
                const xx = x + dx;
                if (xx < 0 || xx >= w) continue;
                const q = yy * w + xx;
                if (pocketKill[q] || frontier[q]) { near = true; break; }
              }
            }
            if (!near) continue;
            const i = p * 4;
            const g = d[i + 1], mx = Math.max(d[i], d[i + 2]);
            const ex = g - mx;
            if (ex <= 8) continue;
            frontier[p] = 1;
            if (pass === 0 && g >= 120 && ex >= 45) { nextKill.push(p); continue; }
            d[i + 1] = mx;
          }
        }
        if (!nextKill.length) break;
        for (let k = 0; k < nextKill.length; k += 1) {
          pocketKill[nextKill[k]] = 1; kill[nextKill[k]] = 1;
        }
      }
    }
    for (let p = 0; p < total; p += 1) if (kill[p]) d[p * 4 + 3] = 0;
  }

  /* 이미 투명한 누끼(Storage PNG)를 캔버스에 올려 테두리를 한 번 더 다듬습니다. */
  function refineCut(img) {
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) return null;
    const scale = Math.min(1, AI_CUT_MAX / Math.max(w0, h0));
    const w = Math.max(2, Math.round(w0 * scale));
    const h = Math.max(2, Math.round(h0 * scale));
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    let frame;
    try { frame = ctx.getImageData(0, 0, w, h); } catch (e) { return null; }
    defringeFrame(frame.data, w, h);
    ctx.putImageData(frame, 0, 0);
    try { return { src: cv.toDataURL("image/png"), ratio: h / w }; } catch (e) { return null; }
  }

  function cutPhoto(img, maxSide) {
    const limit = maxSide || CUT_MAX;
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return null;
    const scale = Math.min(1, limit / Math.max(natW, natH));
    const w = Math.max(2, Math.round(natW * scale));
    const h = Math.max(2, Math.round(natH * scale));
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);

    let frame;
    try { frame = ctx.getImageData(0, 0, w, h); } catch (err) { return null; } /* 다른 출처 사진 — 캔버스를 읽을 수 없음 */
    const d = frame.data;
    const total = w * h;

    /* 배경색은 테두리에서 찾습니다. 모서리가 흰색이어도 안쪽이 검은 배경인
       사진(둥근 모서리만 흰 제품컷)이 있어, 테두리 전체를 16단계로 나눠
       가장 많은 색 하나(또는 확실히 다른 두 색)를 배경으로 봅니다. */
    const ring = Math.max(2, Math.round(Math.min(w, h) * 0.012));
    const bins = new Map();
    let borderN = 0;
    const addPx = (x, y) => {
      const i = (y * w + x) * 4;
      const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
      let b = bins.get(key);
      if (!b) { b = { n: 0, r: 0, g: 0, b: 0 }; bins.set(key, b); }
      b.n += 1; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2];
      borderN += 1;
    };
    for (let x = 0; x < w; x += 1) {
      for (let k = 0; k < ring; k += 1) { addPx(x, k); addPx(x, h - 1 - k); }
    }
    for (let y = 0; y < h; y += 1) {
      for (let k = 0; k < ring; k += 1) { addPx(k, y); addPx(w - 1 - k, y); }
    }
    const palette = [...bins.values()]
      .map((b) => ({ n: b.n, c: [b.r / b.n, b.g / b.n, b.b / b.n] }))
      .sort((a, b) => b.n - a.n);
    if (!palette.length || palette[0].n < borderN * 0.3) return null;
    const bgColors = [palette[0].c];
    const second = palette[1];
    if (second && second.n >= borderN * 0.12) {
      const gap = Math.hypot(second.c[0] - bgColors[0][0], second.c[1] - bgColors[0][1], second.c[2] - bgColors[0][2]);
      if (gap > 60) bgColors.push(second.c);
    }

    const dist = new Float32Array(total);
    const bgOf = new Uint8Array(total);
    for (let p = 0, i = 0; p < total; p += 1, i += 4) {
      let best = Infinity;
      let bi = 0;
      for (let k = 0; k < bgColors.length; k += 1) {
        const dr = d[i] - bgColors[k][0], dg = d[i + 1] - bgColors[k][1], db = d[i + 2] - bgColors[k][2];
        const dd = dr * dr + dg * dg + db * db;
        if (dd < best) { best = dd; bi = k; }
      }
      dist[p] = Math.sqrt(best);
      bgOf[p] = bi;
    }

    /* 배경색이 크로마키 초록이면 경계의 안티에일리어싱 폭이 넓어 톨러런스를 조금 넓힙니다.
       초록은 제품 색과 거리가 멀어 넓혀도 제품을 먹지 않습니다 — 흰 배경＋크림 제품처럼
       배경과 제품 색이 가까운 경우에만 톨러런스가 위험했습니다.
       모델이 지시를 어기고 흰 배경을 돌려준 경우에는 예전 값(24/13) 그대로 동작합니다. */
    const keyGreen = bgColors.some((c) => c[1] > 140 && c[1] - Math.max(c[0], c[2]) > 74);
    const tol = keyGreen ? 38 : 24;            /* 이 거리까지는 배경 */
    const soft = keyGreen ? 16 : 13;           /* 그 너머 이 폭만큼 부드럽게 */
    const lim = tol + soft;
    const mask = new Uint8Array(total);
    const stack = new Int32Array(total);
    let sp = 0;
    const seed = (p) => {
      if (!mask[p] && dist[p] < lim) { mask[p] = 1; stack[sp++] = p; }
    };
    for (let x = 0; x < w; x += 1) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y += 1) { seed(y * w); seed(y * w + w - 1); }
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) seed(p - 1);
      if (x < w - 1) seed(p + 1);
      if (y > 0) seed(p - w);
      if (y < h - 1) seed(p + w);
    }

    let cleared = 0;
    for (let p = 0; p < total; p += 1) if (mask[p]) cleared += 1;
    /* 아무것도 지워지지 않았거나(배경이 제품과 붙어 있음) 지워진 곳이 3% 미만이면 실패로 봅니다. */
    if (cleared < total * 0.03 || cleared > total * 0.97) return null;

    /* 반지처럼 안쪽에 갇힌 순백 배경도 투명하게 — 아주 순수한 흰색일 때만.
       (마더오브펄처럼 은은한 제품색은 건드리지 않습니다.) */
    const seen = new Uint8Array(total);
    for (let p = 0; p < total; p += 1) if (mask[p]) seen[p] = 1;
    const stack2 = new Int32Array(total);
    const members = new Int32Array(total);
    /* 크로마키는 경계가 넓게 번져 '순수 그린' 판정을 조금 느슨하게 둡니다(제품 색과는 거리가 멀어 안전). */
    const solidLim = keyGreen ? Math.max(8, tol * 0.34) : 8;
    const meanLim = keyGreen ? Math.max(7, tol * 0.4) : 7;
    for (let p0 = 0; p0 < total; p0 += 1) {
      if (seen[p0] || dist[p0] >= tol) continue;
      let sp2 = 0;
      let mc = 0;
      stack2[sp2++] = p0;
      seen[p0] = 1;
      let sum = 0;
      let solid = 0;
      while (sp2 > 0) {
        const q = stack2[--sp2];
        members[mc++] = q;
        sum += dist[q];
        if (dist[q] < solidLim) solid += 1;
        const qx = q % w;
        const qy = (q - qx) / w;
        const push = (qq) => {
          if (!seen[qq] && dist[qq] < tol) { seen[qq] = 1; stack2[sp2++] = qq; }
        };
        if (qx > 0) push(q - 1);
        if (qx < w - 1) push(q + 1);
        if (qy > 0) push(q - w);
        if (qy < h - 1) push(q + w);
      }
      if (mc >= total * 0.004 && solid >= mc * 0.82 && sum / mc < meanLim) {
        for (let k = 0; k < mc; k += 1) mask[members[k]] = 1;
      }
    }

    const alpha = new Float32Array(total);
    for (let p = 0; p < total; p += 1) {
      if (!mask[p]) { alpha[p] = 1; continue; }
      alpha[p] = Math.min(1, Math.max(0, (dist[p] - (tol - soft)) / (2 * soft)));
    }
    /* 한 번 부드럽게 — 계단 없이 사라지도록 */
    const blur = new Float32Array(total);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = y * w + x;
        let sum = alpha[p] * 4;
        let wsum = 4;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (!dx && !dy) continue;
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += alpha[yy * w + xx];
            wsum += 1;
          }
        }
        blur[p] = sum / wsum;
      }
    }

    /* 잘라낼 상자 — 줄/칸마다 '제대로 된' 픽셀이 있는 곳만 인정해
       먼지처럼 남은 점 하나가 화보를 길게 늘어뜨리지 않게 합니다. */
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    const rowMin = Math.max(2, Math.round(w * 0.006));
    const colMin = Math.max(2, Math.round(h * 0.006));
    const rowHits = new Int32Array(h);
    const colHits = new Int32Array(w);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (blur[y * w + x] > 0.5) { rowHits[y] += 1; colHits[x] += 1; }
      }
    }
    for (let y = 0; y < h; y += 1) {
      if (rowHits[y] >= rowMin) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    for (let x = 0; x < w; x += 1) {
      if (colHits[x] >= colMin) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    }
    if (x1 < 0 || y1 < 0) {
      /* 아주 얇은 사슬처럼 줄 기준으로는 잡히지 않는 제품 — 전체 픽셀로 되돌아갑니다. */
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (blur[y * w + x] > 0.04) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
    }
    if (x1 < 0) return null;
    x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2);
    x1 = Math.min(w - 1, x1 + 2); y1 = Math.min(h - 1, y1 + 2);
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;

    const out = document.createElement("canvas");
    out.width = bw; out.height = bh;
    const octx = out.getContext("2d");
    if (!octx) return null;
    const outFrame = octx.createImageData(bw, bh);
    const od = outFrame.data;
    for (let y = 0; y < bh; y += 1) {
      for (let x = 0; x < bw; x += 1) {
        const p = (y + y0) * w + (x + x0);
        const i = p * 4;
        const o = (y * bw + x) * 4;
        /* 테두리를 반 픽셀 안쪽으로 — 흰 배경과 섞인 가장자리 색이 남지 않게. */
        const a = Math.min(1, Math.max(0, (blur[p] - 0.6) / 0.4));
        if (a <= 0.012) { od[o] = 255; od[o + 1] = 255; od[o + 2] = 255; od[o + 3] = 0; continue; }
        const k = Math.max(a, 0.12);
        const bc = bgColors[bgOf[p]];
        od[o] = Math.max(0, Math.min(255, (d[i] - (1 - a) * bc[0]) / k));
        od[o + 1] = Math.max(0, Math.min(255, (d[i + 1] - (1 - a) * bc[1]) / k));
        od[o + 2] = Math.max(0, Math.min(255, (d[i + 2] - (1 - a) * bc[2]) / k));
        od[o + 3] = Math.round(Math.min(1, a) * 255);
      }
    }
    defringeFrame(od, bw, bh, bgColors);
    octx.putImageData(outFrame, 0, 0);
    try {
      return { src: out.toDataURL("image/png"), ratio: bh / bw };
    } catch (err) {
      return null;
    }
  }

  function cutPhotoFor(url) {
    if (cutCache.has(url)) return Promise.resolve(cutCache.get(url));
    if (cutJobs.has(url)) return cutJobs.get(url);
    const job = loadPhoto(url)
      .then((img) => cutPhoto(img))
      .catch(() => null)
      .then((res) => {
        cutCache.set(url, res || null);
        cutJobs.delete(url);
        return res || null;
      });
    cutJobs.set(url, job);
    return job;
  }

  /* ---------------------------------------------- AI 상품 사진 누끼 (한 번만)
     손·마룻바닥·배경이 함께 찍힌 실물 사진을 cutout-item 함수로 보내
     크로마키 초록(#00FF00) 배경 위 제품 단독 컷을 받고, 브라우저에서 그 초록 배경을
     투명하게 만들어 Storage 에 저장합니다. (흰 배경 컷이 와도 그대로 처리합니다.)
     · 저장된 누끼가 있으면 AI 를 부르지 않습니다 (다시 열어도 과금 0).
     · 실패하면 예전의 로컬 누끼(모서리 단색 배경)나 모서리 눕히기로 조용히 넘어갑니다. */

  const aiCutJobs = new Map();   /* item.id → 진행 중인 Promise */
  const aiCutTried = new Set();  /* 이번 실행에서 이미 AI 를 불러 본 제품 (실패 반복 과금 방지) */
  let aiCutCount = 0;            /* 이번 앱 실행에서 새로 만든 AI 누끼 수 */

  function loadDataUrl(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("image decode failed"));
      im.src = url;
    });
  }

  /* AI 에 보낼 사진 — 긴 변 1280px, JPEG 86%. 원본 비율에 맞는 출력 비율도 함께. */
  function aiSourceFrom(img) {
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) return null;
    const scale = Math.min(1, 1280 / Math.max(w0, h0));
    const w = Math.max(2, Math.round(w0 * scale));
    const h = Math.max(2, Math.round(h0 * scale));
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    let data;
    try { data = cv.toDataURL("image/jpeg", 0.86); } catch (e) { return null; }
    const ratio = h / w;
    const aspect = ratio > 1.55 ? "9:16" : ratio > 1.15 ? "3:4" : ratio < 0.65 ? "16:9" : ratio < 0.87 ? "4:3" : "1:1";
    return { data, aspect };
  }

  function pieceFor(itemId) {
    return document.querySelector(`.jb-piece[data-open-item="${itemId}"]`);
  }

  function markPending(itemId) {
    const piece = pieceFor(itemId);
    if (piece && !piece.classList.contains("is-cut")) piece.classList.add("is-ai-pending");
  }

  function unmarkPending(itemId) {
    const piece = pieceFor(itemId);
    if (piece) piece.classList.remove("is-ai-pending");
  }

  function applyCut(it, cut) {
    if (!cut) return;
    cutCache.set(`cut:${it.id}`, cut);
    const piece = pieceFor(it.id);
    if (piece) {
      const img = piece.querySelector("img");
      if (img) img.src = cut.src;
      piece.classList.remove("is-ai-pending", "is-tile");
      piece.classList.add("is-cut");
    }
    relayoutScene();
  }

  function applyLocalCut(it, res) {
    const piece = pieceFor(it.id);
    if (!piece) return res;
    const img = piece.querySelector("img");
    if (!img) return res;
    piece.classList.remove("is-ai-pending");
    if (res) {
      img.src = res.src;
      piece.classList.remove("is-tile");
      piece.classList.add("is-cut");
      relayoutScene();
    } else {
      piece.classList.remove("is-cut");
      piece.classList.add("is-tile");
    }
    return res;
  }

  function fallbackLocalCut(it) {
    const url = photoUrl(it.photo_path);
    if (!url) return Promise.resolve(null);
    return cutPhotoFor(url).then((res) => applyLocalCut(it, res));
  }

  /* 저장된 AI 누끼 한 장을 불러와 비율을 재고 얹습니다.
     서명 URL 이 만료된 경우엔 다음에 열 때 새로 서명되도록 표시만 지우고,
     이번 화면은 로컬 누끼로 조용히 넘어갑니다(다시 AI 를 부르지 않음). */
  function loadSavedCut(outUrl, it) {
    return loadPhoto(outUrl)
      .then((img) => {
        /* 예전에 저장된 누끼도 흰 테두리가 남지 않게 한 번 다듬어 얹습니다.
           (Storage 의 원본 PNG 는 그대로 두고, 화면에 쓰는 사본만 다듬습니다.) */
        const refined = refineCut(img);
        const cut = refined || {
          src: outUrl,
          ratio: (img.naturalWidth || 1) ? (img.naturalHeight || 1) / (img.naturalWidth || 1) : 0.8
        };
        cutCache.set(outUrl, cut);
        applyCut(it, cut);
        return cut;
      })
      .catch(() => {
        delete state.cutouts[cutoutPath(it.id)];
        return fallbackLocalCut(it);
      });
  }

  /* 한 제품의 실물 사진 → AI 누끼 → Storage 저장. 같은 제품은 동시에 한 번만. */
  function makeAiCutout(it) {
    if (aiCutJobs.has(it.id)) return aiCutJobs.get(it.id);
    /* 한 번 실패한 제품은 이번 실행에서 다시 AI 를 부르지 않습니다. */
    if (aiCutTried.has(it.id)) return fallbackLocalCut(it);
    const gen0 = cutGen.get(it.id) || 0;   /* 사진 교체 세대 — 진행 중 사진이 바뀌면 옛 결과를 버립니다 */
    const job = (async () => {
      const url = photoUrl(it.photo_path);
      if (!url) return null;
      if (aiCutCount >= AI_CUT_BUDGET) return fallbackLocalCut(it);
      aiCutCount += 1;
      aiCutTried.add(it.id);
      markPending(it.id);
      try {
        const img = await loadPhoto(url);
        const src = aiSourceFrom(img);
        if (!src) throw new Error("canvas export failed");
        const { data, error } = await Promise.race([
          sb.functions.invoke("cutout-item", {
            body: {
              image: src.data,
              mimeType: "image/jpeg",
              brand: it.brand || "",
              name: it.name || "",
              aspect: src.aspect,
              key: "green",          /* 크로마키 배경으로 받아 흰·크림 제품 테두리를 살립니다 */
            },
          }),
          /* 서버가 응답하지 않아도 사진이 영원히 흐리게 남지 않도록 60초 상한 */
          new Promise((_, reject) => setTimeout(() => reject(new Error("cutout timeout")), 60_000)),
        ]);
        if (error) throw error;
        if (!data || !data.ok || !data.image) throw new Error((data && data.error) || "cutout failed");

        const cutImg = await loadDataUrl(data.image);
        const cut = cutPhoto(cutImg, AI_CUT_MAX);   /* 크로마키 초록(옛 흰 배경도) → 투명 */
        if (!cut) throw new Error("background removal failed");

        /* 그사이 사진이 바뀌었으면 옛 누끼를 저장·표시하지 않습니다. */
        if ((cutGen.get(it.id) || 0) !== gen0) return null;

        const path = cutoutPath(it.id);
        try {
          const prevCutUrl = state.cutouts[path] || "";
          if (prevCutUrl) cutCache.delete(prevCutUrl);
          cutCache.delete(path);
          await uploadFile(path, dataUrlToBlob(cut.src), "image/png");
          const { data: signed } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
          state.cutouts[path] = (signed && signed.signedUrl) || "";
          clearCutStale(it.id);          /* 새 누끼가 Storage 에 저장됨 — 이제 옛 표시를 지웁니다 */
          /* 자랑하기를 켜 둔 보석함이면 공개 사본에도 새 누끼를 조용히 반영합니다. */
          scheduleShowcaseSync();
        } catch (saveErr) {
          /* 저장에 실패해도 이번 화면에서는 투명 누끼를 그대로 보여 줍니다. */
          console.warn("cutout save failed", saveErr);
        }
        if ((cutGen.get(it.id) || 0) !== gen0) return null;
        applyCut(it, cut);
        return cut;
      } catch (e) {
        console.warn("ai cutout failed", it.id, e);
        /* 요청이 몰려 429 가 오면 이번 화면의 남은 누끼는 3장씩으로 낮춥니다. */
        if (isRateLimited(e)) cutParallelNow = Math.min(cutParallelNow, CUT_PARALLEL_SAFE);
        unmarkPending(it.id);
        return fallbackLocalCut(it);
      } finally {
        if (aiCutJobs.get(it.id) === job) aiCutJobs.delete(it.id);
      }
    })();
    aiCutJobs.set(it.id, job);
    return job;
  }

  /* 화보를 그린 뒤, 사진이 있는 제품의 누끼를 준비합니다.
     (저장된 누끼 → 바로 / 없는 사진 → AI 한 번 / AI 실패 → 로컬 누끼)
     예전에는 한 장씩 차례로 만들어 5장이면 9초×5=45초 걸렸는데, 이제 5장까지
     동시에 보내 같은 5장을 10초 안팎에 끝냅니다. 서버가 요청 몰림(429)을 돌려주면
     그때부터는 3장씩으로 낮춰 천천히 채웁니다. */
  const CUT_PARALLEL = 5;         /* 동시에 AI 에 보내는 사진 수 */
  const CUT_PARALLEL_SAFE = 3;    /* 요청이 몰렸을 때(429) 줄이는 수 */
  let cutParallelNow = CUT_PARALLEL;
  let cutRunning = 0;
  let cutQueue = [];              /* 아직 시작하지 않은 제품 */
  let cutFirstOfBatch = true;

  /* 서버가 "요청이 몰렸다"고 했는지 — 429 · RATE_LIMIT · BUSY */
  function isRateLimited(e) {
    if (!e) return false;
    const st = (e.context && e.context.status) || e.status || 0;
    const msg = String(e.message || e) + " " + String(e.code || "");
    return st === 429 || /429|RATE_LIMIT|rate limit|too many|많아/i.test(msg);
  }

  function queueCutouts(list) {
    const started = [];
    list.forEach((it) => {
      const url = photoUrl(it.photo_path);
      if (!url) return;
      if (cutCache.has(`cut:${it.id}`)) return;
      if (isCutStale(it.id)) cutCache.delete(url);   /* 사진 교체 직후 — 새 사진으로 다시 만듭니다 */
      const saved = cutoutUrlFor(it);
      if (saved) { loadSavedCut(saved, it); return; }
      if (cutCache.has(url)) { applyLocalCut(it, cutCache.get(url)); return; }
      if (aiCutJobs.has(it.id) || aiCutTried.has(it.id)) return;
      if (started.indexOf(it.id) >= 0) return;
      started.push(it.id);
      cutQueue.push(it);
    });
    pumpCuts();
  }

  function pumpCuts() {
    while (cutRunning < cutParallelNow && cutQueue.length) {
      const it = cutQueue.shift();
      cutRunning += 1;
      const wait = cutFirstOfBatch ? 30 : 40;   /* 화면이 먼저 그려질 숨 고르기 */
      cutFirstOfBatch = false;
      new Promise((res) => setTimeout(res, wait))
        .then(() => makeAiCutout(it))
        .catch(() => null)
        .then(() => {
          cutRunning -= 1;
          pumpCuts();
        });
    }
  }

  /* 제품 한 점의 누끼 상태(투명 PNG 와 세로/가로 비율) */
  function cutInfoFor(it) {
    const own = cutCache.get(`cut:${it.id}`);
    if (own) return own;
    const saved = cutoutUrlFor(it);
    if (saved) return cutCache.get(saved) || { src: saved, ratio: 0 };
    const url = photoUrl(it.photo_path);
    return url ? (cutCache.get(url) || null) : null;
  }

  /* ------------------------------------------------ 화보 위 배치 — 크기와 구도
     · 제품 종류에 따라 크기를 나눕니다. 반지가 가방만 해 보이지 않게 —
       가방 36~40% · 지갑/파우치 27~31% · 주얼리/시계 19~23%(가방의 약 58%).
     · 딱딱한 좌우 줄 맞춤 대신, 큰 가방을 먼저 놓고 작은 주얼리가 그 곁에 살짝
       기대듯 모이는 에디토리얼 플랫레이로 배치합니다. 제품 본체(사진)와 클릭
       영역은 서로 겹치지 않고, 회전한 바운딩 박스의 모서리만 조금 어우러집니다.
       작은 주얼리가 가방 위(z-index)에 놓입니다.
     · 사진 없는 제품(메달)은 빈칸을 기계적으로 채우지 않고 제품 곁 여백에
       자연스럽게 흩어 놓습니다.
     · 아래 27%는 작은 서명(Worthique) 자리로 비워 둡니다. */

  const KIND_RULES = [
    { id: "wallet",
      words: ["카드월렛", "카드지갑", "카드홀더", "카드 홀더", "지갑", "월렛", "파우치",
        "wallet", "cardholder", "card holder", "pouch"] },
    { id: "jewelry",
      words: ["반지", "링", "팔찌", "브레이슬릿", "뱅글", "목걸이", "네크리스", "펜던트",
        "귀걸이", "이어링", "시계", "브로치", "주얼리",
        "ring", "bracelet", "bangle", "necklace", "pendant", "earring", "watch", "brooch",
        "jewelry", "jewellery"] },
    { id: "bag",
      words: ["가방", "백", "플랩", "토트", "클러치", "숄더", "크로스", "버킷", "쇼퍼", "백팩",
        "bag", "tote", "flap", "clutch", "shoulder", "crossbody", "bucket", "shopper", "backpack"] }
  ];
  const kindCache = new Map();

  /* 제품 하나의 화보 속 종류 — 카탈로그 분류 → 이름·스펙 낱말 순으로 봅니다. */
  function itemKind(it) {
    if (!it) return "other";
    if (it.id && kindCache.has(it.id)) return kindCache.get(it.id);
    let kind = "other";
    let cat = String(it.category || "").trim();
    if (!cat) {
      const m = findCatalogMatch(it.brand, it.name, it.spec);
      if (m) cat = String(m.category || "");
    }
    if (cat) {
      if (/지갑|파우치|월렛/.test(cat)) kind = "wallet";
      else if (/가방|백/.test(cat)) kind = "bag";
      else if (/주얼리|시계|액세서리|벨트|스카프|선글라스/.test(cat)) kind = "jewelry";
    }
    if (kind === "other") {
      /* 스털링(은)·백금은 '링'·'백' 낱말로 잘못 읽히므로 먼저 지웁니다. */
      const text = `${it.brand || ""} ${it.name || ""} ${it.spec || ""}`
        .toLowerCase().replace(/스털링/g, " ").replace(/백금/g, " ");
      const has = (w) => (w.length <= 1
        ? new RegExp(`(^|[^0-9a-z가-힣])${w}([^0-9a-z가-힣]|$)`).test(text)
        : text.indexOf(w) >= 0);
      if (KIND_RULES[0].words.some(has)) kind = "wallet";
      else if (KIND_RULES[1].words.some(has) || /\d{2}\s*mm/.test(text)) kind = "jewelry";
      else if (KIND_RULES[2].words.some(has) || /[가-힣]백(\s|$)/.test(text)
        || /캐비어|카프스킨|램스킨|고트스킨|레더|스웨이드/.test(text)) kind = "bag";
    }
    if (it.id) kindCache.set(it.id, kind);
    return kind;
  }

  /* 주얼리도 실물처럼 두 갈래 — 반지·귀걸이는 손끝만 하고, 팔찌·목걸이·시계는 길게 늘어집니다. */
  const JEWEL_RING_WORDS = ["반지", "링", "귀걸이", "이어링", "이어커프", "이어 커프", "커프", "피어싱",
    "스터드", "브로치", "ring", "earring", "ear cuff", "piercing", "stud", "brooch"];
  const JEWEL_LONG_WORDS = ["팔찌", "브레이슬릿", "브레이슬렛", "뱅글", "목걸이", "네크리스", "펜던트", "시계",
    "bracelet", "bangle", "necklace", "pendant", "watch"];

  function jewelryForm(it, ratio) {
    let cat = String((it && it.category) || "").trim();
    if (!cat) {
      const m = it ? findCatalogMatch(it.brand, it.name, it.spec) : null;
      if (m) cat = String(m.category || "");
    }
    const text = `${cat} ${(it && it.brand) || ""} ${(it && it.name) || ""} ${(it && it.spec) || ""}`
      .toLowerCase().replace(/스털링/g, " ").replace(/백금/g, " ");
    const has = (w) => (w.length <= 1
      ? new RegExp(`(^|[^0-9a-z가-힣])${w}([^0-9a-z가-힣]|$)`).test(text)
      : text.indexOf(w) >= 0);
    if (JEWEL_RING_WORDS.some(has)) return "ring";
    if (JEWEL_LONG_WORDS.some(has)) return "long";
    return ratio && ratio >= 1.35 ? "long" : "ring";   /* 낱말이 없으면 사진이 세로로 긴지로 */
  }

  /* 종류별 화보 폭(%) — 기준 폭(base)에 종류별 비율을 곱하고 한도를 둡니다.
     주얼리는 가방 옆에서 실물 비율로 아담하게 — 반지·귀걸이 12~14%, 팔찌·목걸이·시계 14~17%. */
  function photoWidthFor(kind, base, it, ratio) {
    if (kind === "jewelry") {
      if (jewelryForm(it, ratio) === "ring") return Math.min(14, base * 0.38);
      return Math.min(17, base * 0.46);
    }
    if (kind === "wallet") return Math.min(31, base * 0.82);
    if (kind === "bag") return base;
    return Math.min(33, base * 0.9);   /* 종류를 모르는 제품은 중간 크기 */
  }

  function boxOverlap(a, b) {
    const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
    const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
    return w > 0 && h > 0 ? w * h : 0;
  }

  function boxGap(a, b) {
    const dx = Math.max(0, Math.max(a.x1, b.x1) - Math.min(a.x2, b.x2));
    const dy = Math.max(0, Math.max(a.y1, b.y1) - Math.min(a.y2, b.y2));
    return Math.sqrt(dx * dx + dy * dy);
  }

  /* 실크 화보의 높이 — 화면 높이의 약 64%(420~520px).
     제품이 15점을 넘어도 보석함이 한없이 길어지지 않게, 넘칠 때는 배치를 조금씩
     줄여 가며 이 상자 안에 조밀하게 담습니다. */
  function jewelBoxCapPx() {
    const h = (typeof window !== "undefined" && window.innerHeight) || 844;
    return Math.max(420, Math.min(520, h * 0.64));
  }

  function sceneLayout(list) {
    const cardW = (document.getElementById("jewelCase") || {}).clientWidth || 358;
    const capH = (jewelBoxCapPx() / cardW) * 100;      /* 상자 높이(폭 대비 %) */
    const minH = Math.min(capH, (420 / cardW) * 100);  /* 너무 납작해지지 않게 420px 하한 */
    let built = null;
    let shrink = 1;
    for (let pass = 0; pass < 10; pass += 1) {
      built = layoutSceneOnce(list, shrink, capH, minH);
      if (built.height <= capH + 0.4) break;
      shrink *= 0.9;
    }
    return built;
  }

  function layoutSceneOnce(list, shrink, capH, minH) {
    const cells = list.map((it) => {
      const url = photoUrl(it.photo_path);
      const cut = cutInfoFor(it);
      return {
        it: it,
        photo: !!url,
        kind: url ? itemKind(it) : "medal",
        ratio: cut && cut.ratio ? cut.ratio : 0.78
      };
    });
    const n = cells.length;
    const padX = 3.4;
    const padTop = 2.8;
    const water = 26;                     /* 아래쪽 작은 서명 자리 */
    const base0 = n === 1 ? 50 : n === 2 ? 42 : n <= 3 ? 39 : n <= 6 ? 34 : n <= 9 ? 30 : n <= 12 ? 27 : 24;
    const base = base0 * shrink;
    const cardW = (document.getElementById("jewelCase") || {}).clientWidth || 358;
    const medalCap = (78 / cardW) * 100;
    const medalW = Math.min(medalCap, n === 1 ? 24 : n <= 4 ? 15 : n <= 9 ? 12 : 9.5) * Math.max(0.72, shrink);

    cells.forEach((c) => {
      const rnd = seededRandom(hashSeed(c.it.id));
      c.rot = c.photo ? (rnd() - 0.5) * (c.kind === "bag" ? 3.4 : 5.6) : (rnd() - 0.5) * 20;
      c.w = c.photo
        ? photoWidthFor(c.kind, base, c.it, c.ratio) * (0.97 + rnd() * 0.05)
        : Math.min(medalCap, medalW * (0.78 + rnd() * 0.34));
      c.ratio = Math.max(0.28, Math.min(3.0, c.ratio));
      c.h = c.photo ? c.w * c.ratio : c.w;
      /* 세로로 긴 사진(목걸이 등)은 높이를 묶어 화보를 잡아먹지 않게 — 주얼리는 더 낮게 */
      const tallCap = c.kind === "jewelry" ? 29 : 42;
      if (c.photo && c.h > tallCap) { c.h = tallCap; c.w = c.h / c.ratio; }
      const rad = Math.abs(c.rot) * Math.PI / 180;
      c.bw = c.w * Math.cos(rad) + c.h * Math.sin(rad);
      c.bh = c.w * Math.sin(rad) + c.h * Math.cos(rad);
    });

    /* 큰 가방이 먼저 자리를 잡고, 지갑 → 주얼리 → 메달 순으로 곁에 모입니다. */
    const rank = { bag: 0, wallet: 1, jewelry: 2, other: 3 };
    const photos = cells.filter((c) => c.photo)
      .map((c, i) => ({ c: c, i: i }))
      .sort((a, b) => (rank[a.c.kind] - rank[b.c.kind]) || (a.i - b.i))
      .map((x) => x.c);
    const medals = cells.filter((c) => !c.photo)
      .map((c, i) => ({ c: c, i: i }))
      .sort((a, b) => (b.c.w - a.c.w) || (a.i - b.i))
      .map((x) => x.c);

    const placed = [];
    const placedBoxes = [];
    /* 후보로 살펴볼 세로 범위 — 서명 자리(water)를 뺀, 지금 상자 안쪽 */
    const LIMIT_Y = Math.max(52, capH - water);

    /* 한 점을 이미 놓인 것들 곁에 — 겹침은 allow(자기 면적 대비)까지만. */
    const place = (c, allow, tune) => {
      const nearPref = tune && tune.near ? tune.near : 1.8;
      const jitter = tune && tune.jitter ? tune.jitter : 5.2;
      const cyPull = tune && tune.cy !== undefined ? tune.cy : 0.05;
      const area = c.bw * c.bh;
      let best = null;
      for (let gy = padTop; gy <= LIMIT_Y - c.bh; gy += 2) {
        for (let gx = padX; gx <= 100 - padX - c.bw; gx += 2) {
          const box = { x1: gx, y1: gy, x2: gx + c.bw, y2: gy + c.bh };
          let over = 0;
          for (const b of placedBoxes) over += boxOverlap(box, b);
          if (over > area * allow) continue;
          const cx = (box.x1 + box.x2) / 2;
          const cy = (box.y1 + box.y2) / 2;
          let score = over * 3.2;
          if (placedBoxes.length) {
            let near = 99;
            placedBoxes.forEach((b) => { near = Math.min(near, boxGap(box, b)); });
            score += Math.abs(near - nearPref) * 0.9;
            if (near > 8) score += (near - 8) * 1.4;
            score += Math.abs(cx - 50) * 0.03;
          } else {
            score += Math.abs(cx - 50) * 0.6;
          }
          score += cy * cyPull;           /* 위에서부터 차곡차곡 */
          /* 같은 자리에 줄 맞춰 서지 않게 — 제품·자리마다 정해진 작은 흔들림 */
          score += seededRandom(hashSeed(`${c.it.id}:${gx}:${gy}`))() * jitter;
          if (!best || score < best.score) best = { score: score, box: box };
        }
      }
      if (!best) {
        const y = placedBoxes.reduce((m, b) => Math.max(m, b.y2), padTop) + 1.4;
        best = { box: { x1: padX, y1: y, x2: padX + c.bw, y2: y + c.bh } };
      }
      placedBoxes.push(best.box);
      placed.push({
        c: c,
        x: (best.box.x1 + best.box.x2) / 2,
        y: (best.box.y1 + best.box.y2) / 2
      });
    };

    photos.forEach((c) => place(c, 0.22));    /* 주얼리가 가방 여백에 살짝 기대듯 */
    /* 메달은 제품 곁 여백에 — 줄 맞춰 서지 않게 흔들림을 크게 (z 아래) */
    medals.forEach((c) => place(c, 0.26, { near: 2.6, jitter: 11, cy: 0.015 }));

    /* 화보 높이는 늘 같은 키(화면의 약 64%) — 작품 수가 적어도 여유 있게,
       남는 자리는 위아래로 고르게 나눠 서명 위에 가운데로 놓습니다. */
    const bottom = placedBoxes.reduce((m, b) => Math.max(m, b.y2), padTop);
    const H = Math.max(minH, capH);
    const shift = Math.max(0, (H - water - bottom) / 2);
    if (shift > 0.2) {
      placed.forEach((p) => { p.y += shift; });
    }

    /* 중심 좌표·폭·회전을 퍼센트로. 작은 주얼리가 위(z)에 옵니다. */
    const pieces = placed.map((p, i) => ({
      it: p.c.it,
      photo: p.c.photo,
      x: p.x,
      y: (p.y / H) * 100,
      w: p.c.w,
      h: p.c.h,
      rot: p.c.rot,
      z: p.c.photo ? (p.c.kind === "bag" ? 40 : p.c.kind === "wallet" ? 46 : 54) : 26,
      delay: 0.3 + i * 0.05
    }));

    return { pieces: pieces, height: H };
  }

  function buildScenePiece(p) {
    const it = p.it;
    const url = photoUrl(it.photo_path);
    const label = `${it.brand || ""} ${it.name || ""}`.trim() || "제품";
    const style = `--x:${p.x.toFixed(2)}%; --y:${p.y.toFixed(2)}%; --w:${p.w.toFixed(2)}%; --rot:${p.rot.toFixed(2)}deg; --z:${p.z}; --s:${(p.scale || 1).toFixed(2)}; --delay:${p.delay.toFixed(2)}s;`;
    const sel = jbEditing && jbSelId && String(jbSelId) === String(it.id) ? " is-sel" : "";
    if (url) {
      const cut = cutInfoFor(it);
      const pending = !cut && aiCutJobs.has(it.id) ? " is-ai-pending" : "";
      return `<button type="button" class="jb-piece is-photo${cut ? " is-cut" : ""}${pending}${sel}" data-open-item="${esc(it.id)}" style="${style}" aria-label="${esc(label)} 상세 보기"><span class="jb-hit" aria-hidden="true"></span><img src="${esc(cut ? cut.src : url)}" alt="" loading="lazy" decoding="async" /></button>`;
    }
    const mono = brandMonogram(it.brand);
    return `<button type="button" class="jb-piece is-medal${sel}" data-open-item="${esc(it.id)}" style="${style}" aria-label="${esc(label)} 상세 보기"><span class="jb-hit" aria-hidden="true"></span><span class="jb-medal" aria-hidden="true"><span class="jb-medal-mono">${esc(mono)}</span></span></button>`;
  }

  /* ======================================================== 보석함 자유 배치
     보기 모드에서는 지금처럼 탭하면 감정서가 열리고, 오른쪽 아래 `편집`을 누르면
     실크 위 제품을 손으로 끌어 옮기고, 손잡이·두 손가락으로 크기와 각도를 바꿉니다.
     자리·배율·각도는 제품 id 기준(localStorage) — 계정·테마가 바뀌어도 내 배치는 그대로. */
  const JB_PLACE_KEY = "worthique_jewel_placement_v1";
  const JB_SCALE_MIN = 0.5;
  const JB_SCALE_MAX = 2.2;
  let jbPlaces = loadJbPlaces();
  let jbEditing = false;
  let jbSelId = null;
  let jbGesture = null;
  const jbPointers = new Map();      // pointerId → { x, y } (두 손가락 제스처)

  /* 저장된 배치(로컬·계정 어디서 왔든)를 같은 규칙으로 다듬습니다. */
  function normalizeJbPlaces(o) {
    if (!o || typeof o !== "object") return {};
    const out = {};
    Object.keys(o).forEach((id) => {
      const p = o[id];
      if (!p || typeof p !== "object") return;
      const x = Number(p.x), y = Number(p.y), s = Number(p.scale), z = Number(p.z), r = Number(p.rotate);
      if (!isFinite(x) || !isFinite(y)) return;
      const item = {
        x: Math.max(2, Math.min(98, x)),
        y: Math.max(2, Math.min(98, y)),
        scale: isFinite(s) ? Math.max(JB_SCALE_MIN, Math.min(JB_SCALE_MAX, s)) : 1,
        rotate: isFinite(r) ? normDeg(r) : null,
        z: isFinite(z) ? z : 0
      };
      /* 실크 화보에서만 잠시 빼 둔 제품(편집 모드의 × 버튼) — 자리는 그대로 둔 채 표시만 합니다. */
      if (p.hidden === true) item.hidden = true;
      out[id] = item;
    });
    return out;
  }

  /* 실크 화보에서 뺀(숨김) 제품 — DB·리스트·총액에는 그대로 남습니다. */
  function isJbHidden(id) {
    const s = jbPlaces[String(id)];
    return !!(s && s.hidden);
  }
  function jbBoxListFor(list) {
    return photoOnly(list).filter((it) => !isJbHidden(it.id));
  }
  function jbHiddenSig() {
    return Object.keys(jbPlaces)
      .filter((id) => jbPlaces[id] && jbPlaces[id].hidden).sort().join(",");
  }
  function jbSceneSig(list) {
    return list.map((it) => `${it.id}:${it.photo_path || ""}:${state.photoRev[it.id] || 0}`).join("|");
  }

  function loadJbPlaces() {
    try {
      const raw = localStorage.getItem(JB_PLACE_KEY);
      const o = raw ? JSON.parse(raw) : null;
      return normalizeJbPlaces(o);
    } catch (e) { return {}; }
  }

  /* 계정(user_metadata)에 담아 둔 배치로 복원 — 기기에 저장된 값이 비어 있을 때만.
     앱을 지우고 다시 깔거나 다른 기기에서 로그인해도 내 보석함 배치가 그대로. */
  function restoreJbPlacesFromUser(user) {
    try {
      const raw = localStorage.getItem(JB_PLACE_KEY);
      let local = null;
      try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      if (local && typeof local === "object" && Object.keys(local).length) return;
      const meta = (user && user.user_metadata) || {};
      const saved = normalizeJbPlaces(meta.jewel_placement);
      if (!Object.keys(saved).length) return;
      jbPlaces = saved;
      localStorage.setItem(JB_PLACE_KEY, JSON.stringify(saved));
    } catch (e) { /* 계정 배치를 못 읽어도 앱은 그대로 */ }
  }

  /* 완료를 누를 때 계정에도 백그라운드 저장 — 실패해도 앱 동작에는 영향 없음.
     (별도 테이블 없이 supabase.auth.updateUser 의 user_metadata 사용) */
  async function pushJbPlacesToUser() {
    try {
      if (!sb || !state.user) return;
      const map = normalizeJbPlaces(jbPlaces);
      if (!Object.keys(map).length) return;
      await sb.auth.updateUser({ data: { jewel_placement: map } });
    } catch (e) { /* 무시 — 다음 완료 때 다시 시도됩니다 */ }
  }

  function normDeg(v) {
    let d = ((v + 180) % 360 + 360) % 360 - 180;
    return Math.round(d * 10) / 10;
  }

  function saveJbPlaces() {
    try {
      const live = new Set((state.items || []).map((it) => String(it.id)));
      const out = {};
      Object.keys(jbPlaces).forEach((id) => { if (live.has(String(id))) out[id] = jbPlaces[id]; });
      jbPlaces = out;
      localStorage.setItem(JB_PLACE_KEY, JSON.stringify(out));
    } catch (e) { /* 저장할 수 없으면 이번 화면에서만 */ }
  }

  /* 기본 배치(sceneLayout)에 저장한 자리·배율·각도를 얹어 줍니다. */
  function withPlacement(p) {
    const s = jbPlaces[String(p.it.id)];
    if (!s) return p;
    return Object.assign({}, p, {
      x: s.x,
      y: s.y,
      scale: s.scale || 1,
      rot: s.rotate != null ? s.rotate : p.rot,
      /* 저장된 앞뒤 순서를 그대로 — 맨 뒤로 내린 값이 기본 순서보다 작아도 따라야 합니다. */
      z: s.z ? s.z : p.z
    });
  }

  /* 지금 화면에 있는 제품의 자리 — 드래그를 처음 시작할 때의 기준점 */
  function currentPlace(id) {
    if (jbPlaces[id]) return jbPlaces[id];
    const el = pieceFor(id);
    if (!el) return null;
    const x = parseFloat(el.style.getPropertyValue("--x"));
    const y = parseFloat(el.style.getPropertyValue("--y"));
    const z = parseFloat(el.style.getPropertyValue("--z"));
    const rot = parseFloat(el.style.getPropertyValue("--rot"));
    return {
      x: isFinite(x) ? x : 50,
      y: isFinite(y) ? y : 50,
      scale: 1,
      rotate: isFinite(rot) ? rot : null,
      z: isFinite(z) ? z : 10
    };
  }

  function applyJbPieceStyle(id) {
    const el = pieceFor(id);
    const s = jbPlaces[id];
    if (!el || !s) return;
    el.style.setProperty("--x", `${s.x.toFixed(2)}%`);
    el.style.setProperty("--y", `${s.y.toFixed(2)}%`);
    el.style.setProperty("--s", String(s.scale || 1));
    if (s.rotate != null) el.style.setProperty("--rot", `${s.rotate.toFixed(2)}deg`);
    if (s.z) el.style.setProperty("--z", String(s.z));
  }

  function setJbPlace(id, patch) {
    const cur = jbPlaces[id] || currentPlace(id);
    if (!cur) return;
    jbPlaces[id] = Object.assign({}, cur, patch);
    applyJbPieceStyle(id);
    scheduleJbHandles();
  }

  /* ================================================ 되돌리기 · 취소 (편집 안에서만)
     편집에 들어올 때 배치 전체를 원본으로 기억해 두고, 취소하면 그대로 되돌립니다.
     위치·크기·각도·앞뒤 순서를 바꿀 때마다 '바꾸기 직전' 배치를 한 단계씩 쌓아,
     되돌리기는 그 한 단계를 풀어 놓습니다. (히스토리는 편집을 나가면 비웁니다) */
  const JB_HISTORY_MAX = 80;
  let jbHistory = [];
  let jbEntry = null;        // { places, raw } — 편집에 들어올 때의 원본 배치
  let jbChangeSnap = null;   // 지금 제스처가 시작되기 전의 배치
  let jbChangePushed = false;

  function jbClonePlaces(o) {
    try { return JSON.parse(JSON.stringify(o || {})); } catch (e) { return {}; }
  }

  function jbPushHistory(snap) {
    jbHistory.push(snap || jbClonePlaces(jbPlaces));
    if (jbHistory.length > JB_HISTORY_MAX) jbHistory.shift();
  }

  /* 제스처(끌기·두 손가락)가 시작될 때 — 아직 아무것도 바뀌지 않은 배치를 잡아 둡니다. */
  function jbBeginGesture() {
    jbChangeSnap = jbClonePlaces(jbPlaces);
    jbChangePushed = false;
  }

  /* 제스처로 처음 자리가 바뀌는 순간 한 번만 기록 — 탭·선택만으로는 쌓지 않습니다. */
  function jbNoteChange() {
    if (jbChangePushed) return;
    jbChangePushed = true;
    jbPushHistory(jbChangeSnap || jbClonePlaces(jbPlaces));
    paintJbTools();
  }

  /* 지금 화면의 제품 순서 — 아래(z 작은 것) → 위 */
  function jbOrder() {
    const scene = $("jewelBoxScene");
    if (!scene) return [];
    return [...scene.querySelectorAll(".jb-piece")].map((el, i) => ({
      id: el.dataset.openItem,
      z: parseFloat(el.style.getPropertyValue("--z")) || 0,
      i: i
    })).sort((a, b) => (a.z - b.z) || (a.i - b.i)).map((x) => x.id);
  }

  /* 앞뒤 순서를 10·20·30… 으로 다시 매깁니다 — 여러 번 올리고 내려도
     z 값이 한쪽으로 기울지 않게(음수로 떨어져 실크 뒤로 숨지 않게). */
  function jbReindexZ(order) {
    order.forEach((id, i) => {
      const cur = currentPlace(id);
      if (!cur) return;
      jbPlaces[id] = Object.assign({}, cur, { z: (i + 1) * 10 });
    });
  }

  /* 지금 배치를 화면 전체에 다시 입힙니다 (되돌리기·취소 공용 — 새로 그리지 않아 애니메이션 없음). */
  function jbApplyAll() {
    const list = jbBoxListFor(state.vaultFiltered || state.items);
    if (!list.length) return;
    const built = sceneLayout(list);
    const kase = $("jewelCase");
    if (kase) kase.style.setProperty("--ar", (built.height / 100).toFixed(4));
    built.pieces.map(withPlacement).forEach((p) => {
      const el = pieceFor(p.it.id);
      if (!el) return;
      el.style.setProperty("--x", `${p.x.toFixed(2)}%`);
      el.style.setProperty("--y", `${p.y.toFixed(2)}%`);
      el.style.setProperty("--w", `${p.w.toFixed(2)}%`);
      el.style.setProperty("--rot", `${p.rot.toFixed(2)}deg`);
      el.style.setProperty("--s", String(p.scale || 1));
      el.style.setProperty("--z", String(p.z));
    });
    scheduleJbHandles();
  }

  /* 실크 화보를 지금 상태(숨김 제품 제외)로 다시 그립니다 — 편집 중 숨기기·되돌리기용.
     입장 애니메이션 없이 그대로 다시 그려 편집 중 화면이 튀지 않습니다. */
  function jbRefreshScene() {
    const list = jbBoxListFor(state.vaultFiltered || state.items);
    state.vaultSceneSig = jbSceneSig(list);
    paintScene(list);
    queueCutouts(list);
    scheduleJbHandles();
    paintJbTools();
  }

  /* 편집 중 선택한 제품을 실크 화보에서만 뺍니다 — DB·리스트·총액은 그대로.
     되돌리기(undo)나 취소로 언제든 다시 담을 수 있습니다. */
  function jbHideSelected() {
    if (!jbEditing || !jbSelId) return;
    const id = String(jbSelId);
    const cur = currentPlace(id) || { x: 50, y: 50, scale: 1, z: 10 };
    jbPushHistory();                            /* 숨기기 직전 배치를 기록 — 되돌리기로 복구 */
    jbPlaces[id] = Object.assign({}, cur, { hidden: true });
    selectJbPiece(null);
    jbRefreshScene();
    showToast("화보에서 뺐어요 · 리스트엔 그대로 있어요 (↺ 되돌리기로 복구)");
  }

  /* top=true → 맨 앞으로, false → 맨 뒤로. 선택한 제품만 순서를 옮깁니다. */
  function jbMoveOrder(top) {
    if (!jbEditing || !jbSelId) return;
    const order = jbOrder();
    const i = order.indexOf(jbSelId);
    if (i < 0) return;
    if (top ? i === order.length - 1 : i === 0) return;   /* 이미 그 자리에 있습니다 */
    jbPushHistory();
    order.splice(i, 1);
    if (top) order.push(jbSelId); else order.unshift(jbSelId);
    jbReindexZ(order);
    jbApplyAll();
    paintJbTools();
  }

  function undoJbChange() {
    if (!jbEditing) return;
    if (!jbHistory.length) {
      /* 되돌릴 기록이 없을 때(앱을 다시 열었을 때 등) — 숨긴 제품이 있으면 모두 다시 담습니다. */
      if (!jbHiddenSig()) return;
      jbPushHistory(jbClonePlaces(jbPlaces));
      Object.keys(jbPlaces).forEach((id) => {
        if (jbPlaces[id] && jbPlaces[id].hidden) {
          const p = Object.assign({}, jbPlaces[id]);
          delete p.hidden;
          jbPlaces[id] = p;
        }
      });
      jbRefreshScene();
      saveJbPlaces();
      paintJbTools();
      return;
    }
    const beforeHidden = jbHiddenSig();
    jbPlaces = jbHistory.pop() || {};
    if (beforeHidden !== jbHiddenSig()) {
      /* 숨김 상태가 바뀌었으면 화면에 제품을 다시 얹거나 빼야 합니다. */
      const keepSel = jbSelId && pieceFor(jbSelId) ? jbSelId : null;
      jbRefreshScene();
      selectJbPiece(keepSel);
    } else {
      jbApplyAll();
    }
    saveJbPlaces();
    paintJbTools();
  }

  /* 취소 — 편집에 들어올 때의 배치로 되돌리고, 저장하지 않은 채 나갑니다. */
  function cancelJbEditing() {
    if (!jbEditing) return;
    const beforeHidden = jbHiddenSig();
    if (jbEntry) {
      jbPlaces = jbClonePlaces(jbEntry.places);
      try {
        if (jbEntry.raw == null) localStorage.removeItem(JB_PLACE_KEY);
        else localStorage.setItem(JB_PLACE_KEY, jbEntry.raw);
      } catch (e) { /* 저장소를 못 써도 화면은 원래대로 */ }
    }
    jbHistory = [];
    jbEntry = null;
    jbChangeSnap = null;
    jbChangePushed = false;
    selectJbPiece(null);
    if (beforeHidden !== jbHiddenSig()) jbRefreshScene();
    else jbApplyAll();
    setJbEditing(false);
  }

  /* 끌거나 키우는 동안엔 손잡이 위치를 프레임마다 한 번만 계산합니다
     (매 pointermove 마다 레이아웃을 읽어 끌림이 버벅이던 것 방지). */
  let jbHandlesRaf = 0;
  function scheduleJbHandles() {
    if (jbHandlesRaf) return;
    jbHandlesRaf = requestAnimationFrame(() => {
      jbHandlesRaf = 0;
      updateJbHandles();
    });
  }

  /* 선택한 제품의 지금 화면 위치 — 손잡이를 그 위에 얹습니다. */
  function jbPieceBox(id) {
    const el = pieceFor(id);
    const kase = $("jewelCase");
    if (!el || !kase) return null;
    const r = el.getBoundingClientRect();
    const c = kase.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return {
      left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height,
      cx: r.left - c.left + r.width / 2, cy: r.top - c.top + r.height / 2,
      clientCx: r.left + r.width / 2, clientCy: r.top + r.height / 2
    };
  }

  function updateJbHandles() {
    const wrap = $("jewelBoxHandles");
    if (!wrap) return;
    if (!jbEditing || !jbSelId) { wrap.hidden = true; return; }
    const box = jbPieceBox(jbSelId);
    if (!box) { wrap.hidden = true; return; }
    const kase = $("jewelCase");
    wrap.hidden = false;
    wrap.style.left = `${box.left - 5}px`;
    wrap.style.top = `${box.top - 5}px`;
    wrap.style.width = `${box.width + 10}px`;
    wrap.style.height = `${box.height + 10}px`;
    /* 선택 테두리 오른쪽 위 모서리의 × — 화보 밖으로 잘리지 않게 상자 안쪽으로 살짝 물립니다. */
    const hideBtn = $("jbHideBtn");
    if (hideBtn && kase) {
      const cw = kase.clientWidth, ch = kase.clientHeight;
      const bw = 28, bh = 28;
      let bx = box.width + 10 - bw + 8;       /* 기본은 오른쪽 위 모서리에 반쯤 걸치게 */
      let by = -10;
      if (cw && box.left - 5 + bx + bw > cw - 2) bx = cw - 2 - bw - (box.left - 5);
      if (ch && box.top - 5 + by < 2) by = 2 - (box.top - 5);
      hideBtn.style.left = `${Math.round(bx)}px`;
      hideBtn.style.top = `${Math.round(by)}px`;
    }
  }

  function paintJbTools() {
    const tools = $("jewelBoxTools");
    const btn = $("jewelBoxEdit");
    const box = $("jewelBox");
    const on = jbEditing;
    if (box) box.classList.toggle("is-editing", on);
    if (tools) tools.hidden = !on;
    if (btn) {
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.setAttribute("aria-label", on ? "보석함 편집 마치기" : "보석함 편집");
    }
    if (tools) {
      tools.querySelectorAll('[data-jb-tool="front"], [data-jb-tool="back"]').forEach((b) => { b.disabled = !jbSelId; });
      const undo = tools.querySelector('[data-jb-tool="undo"]');
      /* 되돌릴 기록이 없어도 숨긴 제품이 있으면 되돌리기로 다시 담을 수 있습니다. */
      if (undo) undo.disabled = !jbHistory.length && !jbHiddenSig();
    }
    updateJbHandles();
  }

  function selectJbPiece(id) {
    jbSelId = id ? String(id) : null;
    document.querySelectorAll("#jewelBoxScene .jb-piece").forEach((el) => {
      el.classList.toggle("is-sel", !!jbSelId && el.dataset.openItem === jbSelId);
    });
    jbPointers.clear();
    jbGesture = null;
    paintJbTools();
  }

  function setJbEditing(on) {
    const next = !!on && (state.vaultFiltered || []).length > 0;
    if (next && !jbEditing) {
      /* 편집 시작 — 지금 배치를 원본으로 기억해 두고 히스토리를 비웁니다. */
      jbEntry = {
        places: jbClonePlaces(jbPlaces),
        raw: (() => { try { return localStorage.getItem(JB_PLACE_KEY); } catch (e) { return null; } })()
      };
      jbHistory = [];
      jbChangeSnap = null;
      jbChangePushed = false;
    }
    if (!next) selectJbPiece(null);
    jbEditing = next;
    const kase = $("jewelCase");
    if (kase) {
      if (next) kase.setAttribute("data-no-swipe", "");
      else kase.removeAttribute("data-no-swipe");
    }
    paintJbTools();
  }

  function finishJbEditing() {
    /* 자리·크기·각도·숨김이 실제로 바뀐 경우에만 공개 보석함을 다시 맞춥니다. */
    let before = null;
    if (jbEntry) { try { before = JSON.stringify(jbEntry.places); } catch (e) { before = null; } }
    saveJbPlaces();
    pushJbPlacesToUser();      /* 계정에도 백그라운드 저장 — 실패해도 화면은 그대로 */
    let changed = true;
    if (before != null) { try { changed = JSON.stringify(jbPlaces) !== before; } catch (e) { changed = true; } }
    jbHistory = [];
    jbEntry = null;
    jbChangeSnap = null;
    jbChangePushed = false;
    setJbEditing(false);
    if (changed) scheduleShowcaseSync();
  }

  function bindJewelEdit() {
    const btn = $("jewelBoxEdit");
    const tools = $("jewelBoxTools");
    const scene = $("jewelBoxScene");
    if (!btn || !tools || !scene) return;
    /* 두 손가락(touch) 핀치가 잡혀 있는 동안 — 포인터 드래그가 절대 끼어들지 않게 */
    let jbTouch = null;

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (jbEditing) finishJbEditing();
      else setJbEditing(true);
    });

    tools.addEventListener("click", (e) => {
      const b = e.target.closest("[data-jb-tool]");
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      const act = b.dataset.jbTool;
      if (act === "front") jbMoveOrder(true);
      else if (act === "back") jbMoveOrder(false);
      else if (act === "undo") undoJbChange();
      else if (act === "cancel") cancelJbEditing();
      else if (act === "done") finishJbEditing();
    });

    /* 선택 테두리 오른쪽 위의 × — 실크 화보에서만 빼기(리스트·총액은 그대로) */
    const hideBtn = $("jbHideBtn");
    if (hideBtn) {
      hideBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        jbHideSelected();
      });
    }

    /* ---------- 한 손가락: 끌어서 옮기기 / 두 손가락: 벌려 키우고 돌리기 ---------- */
    const pieceCenter = (id) => {
      const box = jbPieceBox(id);
      return box ? { x: box.clientCx, y: box.clientCy } : null;
    };

    /* 끄는 동안에는 0.4초 전환을 끄고 손끝을 그대로 따라오게 합니다. */
    const grabOn = () => { const box = $("jewelBox"); if (box) box.classList.add("is-grab"); };
    const grabOff = () => { const box = $("jewelBox"); if (box) box.classList.remove("is-grab"); };

    scene.addEventListener("pointerdown", (e) => {
      if (!jbEditing) return;
      /* 두 손가락 핀치가 이미 잡혔으면 포인터 경로는 손을 뗍니다. */
      if (jbTouch) return;
      const el = e.target.closest(".jb-piece");
      if (!el) return;
      /* 두 번째 손가락 — 선택을 바꾸지 않고 아래 두 손가락(touch) 경로가 맡습니다. */
      if (e.isPrimary === false && jbSelId) return;
      const id = el.dataset.openItem;
      jbBeginGesture();
      jbPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
      grabOn();

      /* 다른 제품을 눌렀을 때는 바로 선택을 바꾸지 않습니다.
         두 손가락 제스처의 첫 손가락이 옆 제품에 닿아도 '선택된 제품'이
         바뀌지 않게 — 실제로 끌거나 탭했을 때만 그 제품을 선택합니다. */
      if (jbSelId !== id) {
        const kase0 = $("jewelCase");
        const rect0 = kase0 ? kase0.getBoundingClientRect() : { width: 358, height: 360 };
        jbGesture = { kind: "maybe", id: id, el: el, rect: rect0, sx: e.clientX, sy: e.clientY };
        e.preventDefault();
        return;
      }

      const cur = currentPlace(id) || { x: 50, y: 50, scale: 1, z: 10 };
      jbPlaces[id] = cur;

      if (jbPointers.size >= 2) {
        const pts = [...jbPointers.values()].slice(0, 2);
        const c = pieceCenter(id);
        jbGesture = {
          kind: "pinch", id,
          d0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
          a0: Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x) * 180 / Math.PI,
          s0: cur.scale || 1,
          r0: cur.rotate != null ? cur.rotate : (parseFloat(el.style.getPropertyValue("--rot")) || 0),
          cx: c ? c.x : null, cy: c ? c.y : null
        };
      } else {
        const kase = $("jewelCase");
        const rect = kase ? kase.getBoundingClientRect() : { width: 358, height: 360 };
        jbGesture = { kind: "drag", id, el, rect, sx: e.clientX, sy: e.clientY, px: cur.x, py: cur.y };
      }
      e.preventDefault();
    });

    scene.addEventListener("pointermove", (e) => {
      if (jbTouch) return;
      if (!jbGesture) return;
      if (jbPointers.has(e.pointerId)) jbPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const g = jbGesture;
      if (g.kind === "maybe") {
        /* 4px 넘게 움직이면 그 제품을 끄는 것으로 — 이때 선택도 옮겨 줍니다 */
        if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 4) return;
        const id = g.id, rect = g.rect, sx = g.sx, sy = g.sy, el = g.el;
        selectJbPiece(id);
        jbPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const cur = currentPlace(id) || { x: 50, y: 50, scale: 1, z: 10 };
        jbPlaces[id] = cur;
        jbGesture = { kind: "drag", id: id, el: el, rect: rect, sx: sx, sy: sy, px: cur.x, py: cur.y };
        grabOn();
        e.preventDefault();
        return;
      }
      if (g.kind === "drag") {
        const dx = e.clientX - g.sx;
        const dy = e.clientY - g.sy;
        jbNoteChange();
        setJbPlace(g.id, {
          x: Math.max(2, Math.min(98, round2(g.px + (dx / g.rect.width) * 100))),
          y: Math.max(2, Math.min(98, round2(g.py + (dy / g.rect.height) * 100)))
        });
      } else if (g.kind === "pinch" && jbPointers.size >= 2) {
        const pts = [...jbPointers.values()].slice(0, 2);
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const a = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x) * 180 / Math.PI;
        const scale = Math.max(JB_SCALE_MIN, Math.min(JB_SCALE_MAX, round2(g.s0 * (d / g.d0))));
        const rotate = normDeg(g.r0 + (a - g.a0));
        jbNoteChange();
        setJbPlace(g.id, { scale, rotate });
      }
      e.preventDefault();
    });

    const endPointer = (e) => {
      jbPointers.delete(e.pointerId);
      if (!jbGesture) return;
      const g = jbGesture;
      if (g.kind === "maybe") {
        /* 움직이지 않은 탭 — 그 제품을 선택합니다 */
        jbGesture = null;
        selectJbPiece(g.id);
        grabOff();
        return;
      }
      try { const el = pieceFor(g.id); if (el) el.releasePointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
      if (jbPointers.size === 1 && g.kind === "pinch") {
        /* 한 손가락이 남으면 그 손가락으로 다시 끌 수 있게 */
        const left = [...jbPointers.values()][0];
        const cur = currentPlace(g.id) || { x: 50, y: 50 };
        const kase = $("jewelCase");
        const rect = kase ? kase.getBoundingClientRect() : { width: 358, height: 360 };
        jbGesture = { kind: "drag", id: g.id, el: pieceFor(g.id), rect, sx: left.x, sy: left.y, px: cur.x, py: cur.y };
      } else if (jbPointers.size === 0) {
        jbGesture = null;
        grabOff();
      }
    };
    scene.addEventListener("pointerup", endPointer);
    scene.addEventListener("pointercancel", endPointer);

    /* ---------- 두 손가락: 실크 무대 어디를 잡아도 선택된 제품이 커지고 돌아갑니다
       작은 반지·메달 위에는 두 손가락이 다 닿지 않으므로, 편집 중 제품이 하나
       선택돼 있으면 무대(.jb-stage) 전체에서 두 손가락을 받습니다.
       touchmove 를 passive:false 로 직접 막아 브라우저 확대(핀치 줌)도 함께 막습니다.
       배율 0.5~2.2배, 각도는 두 손가락이 회전한 만큼 — 처음 잡은 크기·각도 기준. */
    const stage = $("jewelBoxStage");
    const pairGap = (a, b) => Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
    const pairAngle = (a, b) => Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * 180 / Math.PI;

    const beginTouchPinch = (e) => {
      if (!jbEditing || !jbSelId || !e.touches || e.touches.length < 2) return false;
      const cur = currentPlace(jbSelId);
      if (!cur) return false;
      jbBeginGesture();
      jbPlaces[jbSelId] = cur;
      const a = e.touches[0];
      const b = e.touches[1];
      const el = pieceFor(jbSelId);
      const rot0 = cur.rotate != null ? cur.rotate
        : (parseFloat((el && el.style.getPropertyValue("--rot")) || "") || 0);
      jbTouch = {
        id: jbSelId,
        d0: pairGap(a, b),
        a0: pairAngle(a, b),
        s0: cur.scale || 1,
        r0: rot0
      };
      jbGesture = null;        /* 포인터 드래그와 겹치지 않게 */
      jbPointers.clear();
      grabOn();
      return true;
    };

    if (stage) {
      stage.addEventListener("touchstart", (e) => {
        if (beginTouchPinch(e)) e.preventDefault();
      }, { passive: false });

      stage.addEventListener("touchmove", (e) => {
        if (!jbEditing) return;
        if (!jbTouch) { if (beginTouchPinch(e)) e.preventDefault(); return; }
        if (!e.touches || e.touches.length < 2) return;
        const a = e.touches[0];
        const b = e.touches[1];
        const next = jbTouch.s0 * (pairGap(a, b) / jbTouch.d0);
        jbNoteChange();
        setJbPlace(jbTouch.id, {
          scale: Math.max(JB_SCALE_MIN, Math.min(JB_SCALE_MAX, round2(next))),
          rotate: normDeg(jbTouch.r0 + (pairAngle(a, b) - jbTouch.a0))
        });
        e.preventDefault();
      }, { passive: false });

      const endTouchPinch = (e) => {
        if (!jbTouch) return;
        const left = e.touches ? e.touches.length : 0;
        if (left >= 2) return;
        const id = jbTouch.id;
        jbTouch = null;
        jbPointers.clear();
        if (e.cancelable) e.preventDefault();
        if (left === 1) {
          /* 한 손가락이 남으면 그 손가락으로 바로 이어서 끌 수 있게 */
          const t = e.touches[0];
          const cur = currentPlace(id) || { x: 50, y: 50, scale: 1 };
          const kase = $("jewelCase");
          const rect = kase ? kase.getBoundingClientRect() : { width: 358, height: 360 };
          jbGesture = { kind: "drag", id: id, el: pieceFor(id), rect: rect,
            sx: t.clientX, sy: t.clientY, px: cur.x, py: cur.y };
        } else {
          jbGesture = null;
          grabOff();
          saveJbPlaces();
        }
      };
      stage.addEventListener("touchend", endTouchPinch, { passive: false });
      stage.addEventListener("touchcancel", endTouchPinch, { passive: false });
    }

    /* 빈 곳을 누르면 선택 해제 */
    scene.addEventListener("click", (e) => {
      if (!jbEditing) return;
      if (!e.target.closest(".jb-piece")) selectJbPiece(null);
    }, true);
  }

  function round2(v) { return Math.round(v * 100) / 100; }


  /* 실크 무대에는 사진이 있는 제품만 — 사진 없는 이니셜 메달은 리스트·합계·룩북에서만.
     (photo_path 가 있으면 사진 등록한 제품) */
  function hasPhotoItem(it) {
    return !!(it && it.photo_path && String(it.photo_path).trim());
  }

  function photoOnly(list) {
    return (list || []).filter(hasPhotoItem);
  }

  /* 보석함 안내 — mode: null(안내 없음) | "empty"(제품 0개) | "nophoto"(제품은 있지만 사진이 없음)
     실크 화보는 그대로 두고 그 위에 조용히 문구와 버튼만 띄웁니다. */
  function setBoxNotice(mode) {
    const empty = $("jewelBoxEmpty");
    const kase = $("jewelCase");
    const on = !!mode;
    if (!empty) return;
    empty.hidden = !on;
    if (kase) kase.classList.toggle("is-empty", on);
    const line = $("jewelBoxEmptyLine");
    if (line) {
      line.innerHTML = mode === "nophoto"
        ? "소장품 사진을 등록하면<br />실크 위에 화보처럼 담겨요."
        : "첫 번째 소장품을 담아,<br />나만의 보석함을 채워 보세요.";
    }
    const first = $("btnFirstItem");
    if (first) first.hidden = mode === "nophoto";
    const listBtn = $("btnGoList");
    if (listBtn) listBtn.hidden = mode !== "nophoto";
    const reopen = $("jewelBoxReopen");
    if (reopen) reopen.style.display = on ? "none" : "";
    const edit = $("jewelBoxEdit");
    if (edit) edit.style.display = on ? "none" : "";
    if (on && jbEditing) setJbEditing(false);
  }

  function setEmptyBox(on) {
    setBoxNotice(on ? "empty" : null);
  }

  function paintScene(list) {
    const scene = $("jewelBoxScene");
    const kase = $("jewelCase");
    if (!scene || !kase) return;
    if (!list.length) { scene.innerHTML = ""; return; }
    const built = sceneLayout(list);
    scene.innerHTML = built.pieces.map(withPlacement).map(buildScenePiece).join("");
    kase.style.setProperty("--ar", (built.height / 100).toFixed(4));
    paintJbTools();
  }

  /* 누끼 비율이 도착하면 제품 자리를 다시 잡습니다(애니메이션은 그대로). */
  let relayoutRaf = 0;
  function relayoutScene() {
    if (relayoutRaf) return;
    relayoutRaf = requestAnimationFrame(() => {
      relayoutRaf = 0;
      const list = jbBoxListFor(state.vaultFiltered || state.items);
      const scene = $("jewelBoxScene");
      const kase = $("jewelCase");
      if (!scene || !kase || !list.length) return;
      const built = sceneLayout(list);
      kase.style.setProperty("--ar", (built.height / 100).toFixed(4));
      const map = new Map([...scene.querySelectorAll(".jb-piece")].map((el) => [el.dataset.openItem, el]));
      built.pieces.map(withPlacement).forEach((p) => {
        const el = map.get(String(p.it.id));
        if (!el) return;
        el.style.setProperty("--x", `${p.x.toFixed(2)}%`);
        el.style.setProperty("--y", `${p.y.toFixed(2)}%`);
        el.style.setProperty("--w", `${p.w.toFixed(2)}%`);
        el.style.setProperty("--rot", `${p.rot.toFixed(2)}deg`);
        el.style.setProperty("--z", String(p.z));
      });
    });
  }

  /* 중앙의 황금빛 W 빛구슬이 응축했다가 지니처럼 펑 터지도록,
     별빛 입자를 한 번만 만들어 둡니다(같은 자리에서 터지게 결정적으로 배치). */
  function seedSparks() {
    const genie = $("jewelBoxGenie");
    if (!genie || genie.dataset.ready === "1") return;
    genie.dataset.ready = "1";
    const rnd = seededRandom(20261207);
    const frag = [];
    for (let i = 0; i < 26; i += 1) {
      const ang = (i / 26) * Math.PI * 2 + (rnd() - 0.5) * 0.36;
      const dist = 0.46 + rnd() * 0.64;
      const ax = (Math.cos(ang) * dist).toFixed(3);
      const ay = (Math.sin(ang) * dist * 0.88).toFixed(3);
      const sz = (3 + rnd() * 4.8).toFixed(1);
      const delay = (0.09 + rnd() * 0.09).toFixed(3);
      const dur = (0.7 + rnd() * 0.26).toFixed(3);
      const dot = rnd() < 0.38 ? " is-dot" : "";
      frag.push(`<i class="jb-spark${dot}" style="--ax:${ax}; --ay:${ay}; --sz:${sz}px; --delay:${delay}s; --dur:${dur}s"></i>`);
    }
    genie.insertAdjacentHTML("beforeend", frag.join(""));
  }

  let jbSettleTimer = 0;
  function playBoxReveal() {
    const box = $("jewelBox");
    const kase = $("jewelCase");
    const genie = $("jewelBoxGenie");
    if (!box || box.hidden) return;
    seedSparks();
    /* 빛이 카드 밖으로 새지 않게, 화보 폭에 맞춰 퍼지는 거리를 잡습니다. */
    if (kase && genie) genie.style.setProperty("--spread", `${Math.round(kase.clientWidth * 0.4)}px`);
    box.classList.remove("is-revealed", "is-settled");
    void box.offsetWidth; /* 애니메이션을 다시 처음부터 */
    box.classList.add("is-revealed");
    /* 입장 애니메이션(0.92s + 제품별 지연)이 모두 끝나면 is-settled 를 붙입니다.
       그 뒤에는 CSS 가 animation 없이 opacity 1 로 제품을 그대로 두므로,
       편집 모드를 드나들거나 화보를 다시 그려도 사진이 사라지거나 다시 펼쳐지지 않습니다. */
    const n = box.querySelectorAll("#jewelBoxScene .jb-piece").length;
    const settleMs = 300 + Math.max(0, n - 1) * 50 + 920 + 150;
    clearTimeout(jbSettleTimer);
    jbSettleTimer = setTimeout(() => { box.classList.add("is-settled"); }, settleMs);
  }

  function renderVault() {
    const items = state.items;
    const chipsWrap = $("brandFilterChips");
    const owned = [];
    items.forEach((it) => { if (it.brand && !owned.includes(it.brand)) owned.push(it.brand); });
    if (state.brandFilter !== "전체" && !owned.includes(state.brandFilter)) state.brandFilter = "전체";

    const box = $("jewelBox");
    const scene = $("jewelBoxScene");
    const wrap = $("vaultList");

    /* 한 화면 통합 — 실크 보석함 → 점 → 총액 카드 → 브랜드 필터 → 소장품 리스트가
       세로로 이어집니다. 실크 보석함과 총액 카드는 언제나 '전체' 소장품 기준이고,
       브랜드 필터 칩 바는 그 아래 리스트에만 적용됩니다. */
    let allSorted = [...items];
    if (state.sortBy === "return") {
      allSorted = sortByReturnDesc(allSorted);
    } else if (state.sortBy === "price") {
      allSorted.sort((a, b) => (b.current_price != null ? b.current_price : b.purchase_price) - (a.current_price != null ? a.current_price : a.purchase_price));
    }
    state.vaultFiltered = allSorted;

    if (chipsWrap) {
      chipsWrap.hidden = !items.length;
      chipsWrap.innerHTML = ["전체", ...owned].map((n) => `
      <button class="chip ${state.brandFilter === n ? "active" : ""}" data-brand-filter="${esc(n)}" type="button">${esc(n)}</button>
    `).join("");
    }

    const filtered = state.brandFilter === "전체" ? allSorted : allSorted.filter((it) => it.brand === state.brandFilter);
    const countEl = $("vaultCountText");
    if (countEl) countEl.innerHTML = withUnits(`보유 제품 ${esc(String(filtered.length))}점`);

    /* 실크 보석함 — 사진이 있는 소장품 전부(필터와 무관). 소장품이 없을 때는 첫 초대만. */
    if (!items.length) {
      state.vaultSceneSig = "";
      if (scene) scene.innerHTML = "";
      if (box) box.hidden = false;
      setEmptyBox(true);
      wrap.innerHTML = "";
      return;
    }
    if (box) box.hidden = false;
    const boxItems = jbBoxListFor(allSorted);
    /* 칩을 눌렀을 때는 아래 리스트만 다시 그립니다 — 실크 화보는 그대로(반짝임도 다시 시작하지 않음). */
    const boxSig = jbSceneSig(boxItems);
    if (state.vaultSceneSig !== boxSig) {
      state.vaultSceneSig = boxSig;
      paintScene(boxItems);
      queueCutouts(boxItems);
      playBoxReveal();
    }
    setBoxNotice(photoOnly(allSorted).length ? null : "nophoto");

    if (!filtered.length) {
      wrap.innerHTML = `
        <div class="card empty-state" style="grid-column:1/-1;">
          <div class="empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 3.4 20.3 9.7 12 20.6 3.7 9.7z"/><path d="M3.9 9.7h16.2"/><path d="M12 9.7v10.6"/></svg>
          </div>
          <div class="empty-title">이 브랜드의 제품이 없어요</div>
          <div class="empty-desc">소장 중인 제품을 등록하고 공식 정가 변동을 확인해 보세요.</div>
          <button class="btn btn-gold btn-sm" data-goto="add">제품 등록하기</button>
        </div>`;
      return;
    }
    wrap.innerHTML = filtered.map(buildItemCardHtml).join("");
  }

  function renderWishlist() {
    const list = state.wishlist;
    const wrap = $("wishList");
    if (!list.length) {
      wrap.innerHTML = `
        <div class="card empty-state" style="grid-column:1/-1;">
          <div class="empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 20.1c-1.4-.9-7.7-4.7-7.7-9.4a4.15 4.15 0 0 1 7.7-2.2 4.15 4.15 0 0 1 7.7 2.2c0 4.7-6.3 8.5-7.7 9.4z"/></svg>
          </div>
          <div class="empty-title">위시리스트가 비어 있어요</div>
        </div>`;
      return;
    }

    wrap.innerHTML = list.map((w) => {
      const url = photoUrl(w.photo_path);
      const thumb = url
        ? `<img src="${esc(url)}" alt="${esc(w.name)}"/>`
        : `<span>${esc(brandMonogram(w.brand))}</span>`;
      const hit = findCatalogMatch(w.brand, w.name, w.spec);
      const knownPrice = w.current_price != null ? Number(w.current_price) : (hit ? Number(hit.current_price) : null);
      const knownDate = w.last_checked || (hit ? hit.checked_at : "");
      const priceLine = knownPrice
        ? `<div class="wish-price num">현재 정가 ${withUnits(esc(fmtKRW(knownPrice)))}${knownDate ? ` <span class="card-sub">· ${esc(formatDate(knownDate))} 확인</span>` : ""}</div>`
        : `<button class="wish-price wish-price-miss" type="button" data-open-wish="${esc(w.id)}">정가 확인하기 ›</button>`;
      return `
        <div class="card wish-card" data-open-wish="${esc(w.id)}">
          <div style="display:flex; gap:12px; align-items:center;">
            <div class="item-thumb">${thumb}</div>
            <div class="item-main">
              <div class="item-brand">${esc(w.brand)}</div>
              <div class="item-name">${esc(w.name)}</div>
              ${w.spec ? `<div class="item-sub">${esc(w.spec)}</div>` : ""}
              ${priceLine}
            </div>
          </div>
          <div style="display:flex; justify-content:flex-end; align-items:center; margin-top:10px; padding-top:10px; border-top:1px solid var(--bg-soft); gap:6px;">
            <button class="btn btn-gold btn-sm" data-wish-move="${esc(w.id)}" type="button">구매 완료</button>
            <button class="btn btn-danger btn-sm" data-wish-delete="${esc(w.id)}" type="button">삭제</button>
          </div>
        </div>
      `;
    }).join("");
  }

  /* --------------------------------------------------- 위시리스트 상세 (v8)
     위시리스트에서도 최신 정가를 다시 찾아볼 수 있게 한 장짜리 상세 화면을 둡니다.
     DB에 정가 열(wishlist.current_price)이 있으면 '정가 저장'까지 됩니다. */
  function openWishDetail(id) {
    const w = state.wishlist.find((x) => x.id === id);
    if (!w) return;
    state.wishSearch = null;
    const bodyEl = $("wishDetailBody");
    if (!bodyEl) return;
    const url = photoUrl(w.photo_path);
    const thumb = url ? `<img src="${esc(url)}" alt="${esc(w.name)}"/>` : `<span>${esc(brandMonogram(w.brand))}</span>`;
    const hit = findCatalogMatch(w.brand, w.name, w.spec);
    const catPrice = w.current_price != null ? Number(w.current_price) : (hit ? Number(hit.current_price) : null);
    const catDate = w.last_checked || (hit ? hit.checked_at : "");

    bodyEl.innerHTML = `
      <div class="modal-head">
        <div style="min-width:0;">
          <div class="item-brand">${esc(w.brand)}</div>
          <h3 class="card-title" style="font-size:18px; margin:2px 0 0;">${esc(w.name)}</h3>
        </div>
        <button class="modal-close" data-close="wishDetailModal" type="button">✕</button>
      </div>

      <div style="display:flex; gap:14px; align-items:center; margin-bottom:12px;">
        <div class="item-thumb" style="width:76px; height:76px;">${thumb}</div>
        <div style="font-size:13px; color:var(--text-sub); line-height:1.6; min-width:0;">
          ${w.spec ? `<div>스펙: <strong>${esc(w.spec)}</strong></div>` : ""}
        </div>
      </div>

      <div class="detail-meta">
        <div class="detail-meta-line">
          <span>현재 정가: <strong class="num">${catPrice ? withUnits(esc(fmtKRW(catPrice))) : "미확인"}</strong>${catDate ? ` <span class="card-sub">(${esc(formatDate(catDate))} 확인)</span>` : ""}</span>
          <a class="source-link detail-mall-link" href="${esc(officialMallUrl(w))}" target="_blank" rel="noopener">공식몰 확인 ↗</a>
        </div>
      </div>

      <div id="wishLookupMsg" class="lookup-status" style="margin-bottom:10px;">정가를 확인하면 최신 공식 정가를 찾아 드려요.</div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-gold btn-sm" id="btnWishLookup" type="button">정가 확인</button>
        <button class="btn btn-primary btn-sm" id="btnWishSavePrice" type="button" style="width:auto; white-space:nowrap;" hidden>이 정가 저장</button>
      </div>

      <div style="display:flex; gap:8px; margin-top:14px;">
        <button class="btn btn-gold" style="flex:1;" data-wish-move="${esc(w.id)}" type="button">구매 완료로 옮기기</button>
        <button class="btn btn-danger" style="flex:1;" data-wish-delete="${esc(w.id)}" type="button">삭제</button>
      </div>
    `;

    const lookupBtn = $("btnWishLookup");
    const saveBtn = $("btnWishSavePrice");
    if (lookupBtn) {
      lookupBtn.addEventListener("click", async () => {
        const msg = $("wishLookupMsg");
        lookupBtn.disabled = true;
        msg.textContent = "정가를 검색하는 중…";
        try {
          const result = await lookupOfficialPrice({ brand: w.brand, name: w.name, spec: w.spec, source_url: "" });
          state.wishSearch = result.found ? result : null;
          if (result.found) {
            const note = String(result.note || "").trim();
            msg.innerHTML = result.catalog
              ? `<strong>카탈로그 정가 ${esc(fmtKRW(result.price))}</strong> · ${esc(catalogBasisLabel(result.catalog.basis))} ${esc(formatDate(result.catalog.checked_at))} 확인`
              : result.estimated
                ? `<strong class="num">${esc(fmtKRW(result.price))}</strong> · <strong>${esc(note || SEARCH_PRICE_NOTE)}</strong>`
                : `<strong>확인됨: ${esc(fmtKRW(result.price))}</strong>`;
            if (state.wishPriceSupported) {
              saveBtn.hidden = false;
              saveBtn.textContent = "이 정가 저장";
            } else {
              saveBtn.hidden = true;
              msg.innerHTML += " <span class=\"card-sub\">(위시리스트에 정가를 저장하려면 SQL을 한 번 실행해 주세요.)</span>";
            }
          } else {
            msg.innerHTML = `${esc(result.reason || "자동 확인이 어려워요.")} ${result.url ? `<a class="source-link" href="${esc(result.url)}" target="_blank" rel="noopener">공식 사이트 ↗</a>` : ""}`;
            saveBtn.hidden = true;
          }
        } catch (e) {
          msg.textContent = "정가를 검색하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
        } finally {
          lookupBtn.disabled = false;
        }
      });
    }
    if (saveBtn) {
      saveBtn.addEventListener("click", async () => {
        const r = state.wishSearch;
        if (!r || !r.found) { showToast("먼저 정가를 검색해 주세요."); return; }
        saveBtn.disabled = true;
        try {
          const { error } = await sb.from("wishlist").update({
            current_price: Number(r.price),
            price_source: r.source || "공식 홈페이지",
            source_url: r.url || officialMallUrl(w),
            last_checked: todayStr()
          }).eq("id", w.id);
          if (error) throw error;
          await loadAll();
          renderAll();
          showToast("위시리스트에 정가를 저장했어요.");
          openWishDetail(w.id);
        } catch (e) {
          showToast("정가를 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
          saveBtn.disabled = false;
        }
      });
    }

    openModal("wishDetailModal");
  }

  function renderSettings() {
    $("brandLinksWrap").innerHTML = BRANDS.map((b) => `
      <div class="switch-row" style="padding:10px 0;">
        <div style="min-width:0;">
          <strong style="font-size:13px;">${esc(b.name)}</strong>
          <span class="card-sub" style="margin-left:6px;">${esc(b.en)}</span>
        </div>
        <a class="source-link" href="${esc(b.home)}" target="_blank" rel="noopener" style="font-size:12px; white-space:nowrap;">공식몰 ↗</a>
      </div>
    `).join("");
    // 관리자(worthique_admins)일 때만 '정가 카탈로그 관리'가 보입니다.
    updateAdminUi();
  }

  /* ---------------------------------------------------------------- 상세 */
  function openItemDetail(id) {
    const it = state.items.find((x) => x.id === id);
    if (!it) return;
    const body = $("detailModalBody");
    const ret = itemReturn(it);
    const home = it.source_url || getBrandInfo(it.brand).home;
    const mallUrl = officialMallUrl(it);
    const isEstimated = it.price_source === "검색 추정가";
    const docs = state.docs.filter((d) => d.item_id === id);

    body.innerHTML = `
      <div class="modal-head">
        <div style="min-width:0;">
          <div class="item-brand">${esc(it.brand)}</div>
          <h3 class="card-title" style="font-size:18px; margin:2px 0 0;">${esc(it.name)}</h3>
        </div>
        <button class="modal-close" data-close="detailModal" type="button">✕</button>
      </div>

      <div style="display:flex; gap:14px; align-items:center; margin-bottom:14px;">
        <div class="item-thumb" style="width:76px; height:76px;">${itemThumbHtml(it)}</div>
        <div style="font-size:13px; color:var(--text-sub); line-height:1.6; min-width:0;">
          ${it.spec ? `<div>스펙: <strong>${esc(it.spec)}</strong></div>` : ""}
          <div>구매일: <strong class="num">${esc(formatDate(it.purchase_date))}</strong></div>
          ${it.purchase_place ? `<div>구매처: <strong>${esc(it.purchase_place)}</strong></div>` : ""}
          <div>구매가격: <strong class="num">${withUnits(esc(fmtKRW(it.purchase_price)))}</strong></div>
          <div>현재 정가: <strong class="num">${it.current_price != null ? withUnits(esc(fmtKRW(it.current_price))) : "미확인"}</strong></div>
          ${it.memo ? `<div>메모: <strong>${esc(String(it.memo).replace(/#/g, "").trim())}</strong></div>` : ""}
        </div>
      </div>

      <div class="hero-diff ${ret.cls}-pill num" style="margin-bottom:14px;">
        ${ret.diff == null ? "정가를 확인하면 상승률이 표시됩니다" : withUnits(ret.diff > 0 ? `▲ ${esc(fmtSignedKRW(ret.diff))} (+${ret.pct}%)` : (ret.diff < 0 ? `▼ ${esc(fmtSignedKRW(ret.diff))} (${ret.pct}%)` : "구매가와 동일"))}
      </div>

      <div class="detail-meta">
        <div class="detail-meta-line">
          <span>마지막 확인: <strong>${esc(it.last_checked ? formatDate(it.last_checked) : "없음")}</strong> (${esc(it.price_source || "미확인")})</span>
          ${mallUrl
            ? `<a class="source-link detail-mall-link" href="${esc(mallUrl)}" target="_blank" rel="noopener">${isEstimated ? "공식몰에서 확인 ↗" : "공식몰 확인 ↗"}</a>`
            : (home ? `<a class="source-link detail-mall-link" href="${esc(home)}" target="_blank" rel="noopener">공식몰 확인 ↗</a>` : "")}
        </div>
      </div>

      <div class="card" style="box-shadow:none; padding:14px; margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
          <span class="card-title">공식 정가 업데이트</span>
          <button class="btn btn-gold btn-sm" id="btnDetailLookup" type="button">정가 확인</button>
        </div>
        <div id="detailLookupMsg" class="card-sub" style="margin-bottom:8px;"></div>
        <div style="display:flex; gap:8px;">
          <input class="form-input num" id="dNewPrice" inputmode="numeric" value="${it.current_price != null ? esc(Number(it.current_price).toLocaleString("ko-KR")) : ""}" placeholder="현재 정가 입력 (원)" />
          <button class="btn btn-primary btn-sm" id="btnSavePricePoint" type="button" style="width:auto; white-space:nowrap;">저장</button>
        </div>
      </div>

      <div class="card" style="box-shadow:none; padding:14px; margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
          <span class="card-title">영수증 · 보증서 보관</span>
          <div style="display:flex; gap:6px; align-items:center;">
            <select class="form-select" id="dDocType" style="width:auto; padding:6px 8px; font-size:12px;">
              <option value="receipt">영수증</option>
              <option value="warranty">보증서</option>
              <option value="certificate">정품카드</option>
              <option value="other">기타</option>
            </select>
            <input type="file" id="dDocInput" accept="image/*,application/pdf" style="display:none;" />
            <button type="button" class="btn btn-outline btn-sm" id="btnAddDoc">+ 사진 추가</button>
          </div>
        </div>
        ${docs.length ? `<div class="doc-grid">${docs.map((d) => {
          const u = photoUrl(d.file_path);
          const isPdf = /\.pdf$/i.test(d.file_path);
          const label = { receipt: "영수증", warranty: "보증서", certificate: "정품카드", repair: "수선", other: "기타" }[d.doc_type] || "서류";
          return `<div class="doc-tile">
            ${isPdf
              ? `<a href="${esc(u || "#")}" target="_blank" rel="noopener" style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;font-size:11px;font-weight:300;color:var(--gold-dark);text-decoration:none;">PDF</a>`
              : (u ? `<img src="${esc(u)}" alt="${esc(label)}" data-doc-preview="${esc(u)}"/>` : `<span style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;font-size:10px;color:var(--text-muted);">불러오는 중</span>`)}
            <button type="button" class="doc-del" data-doc-delete="${esc(d.id)}" data-item="${esc(it.id)}">✕</button>
            <span class="doc-type">${esc(label)}</span>
          </div>`;
        }).join("")}</div>`
        : `<div class="card-sub">구매 영수증이나 정품 보증서 사진을 올려두면 필요할 때 바로 꺼내볼 수 있어요.</div>`}
      </div>

      <div style="display:flex; gap:8px;">
        <button class="btn btn-outline" style="flex:1;" data-edit-item="${esc(it.id)}" type="button">수정</button>
        <button class="btn btn-danger" style="flex:1;" data-delete-item="${esc(it.id)}" type="button">삭제</button>
      </div>
    `;

    attachCommaFormatter($("dNewPrice"));
    bindDetailEvents(it);
    openModal("detailModal");
  }

  function bindDetailEvents(it) {
    const addBtn = $("btnAddDoc");
    const input = $("dDocInput");
    if (addBtn && input) {
      addBtn.addEventListener("click", () => input.click());
      input.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        addBtn.disabled = true;
        addBtn.textContent = "올리는 중…";
        const docType = ($("dDocType") && $("dDocType").value) || "receipt";
        try {
          await addDocument(it, file, docType);
          await loadAll();
          renderAll();
          openItemDetail(it.id);
          showToast("서류를 보관했어요.");
        } catch (err) {
          showToast(errorMessage(err));
          addBtn.disabled = false;
          addBtn.textContent = "+ 사진 추가";
        }
      });
    }

    let detailSource = it.price_source || "직접 입력";
    const lookupBtn = $("btnDetailLookup");
    if (lookupBtn) {
      lookupBtn.addEventListener("click", async () => {
        const msg = $("detailLookupMsg");
        lookupBtn.disabled = true;
        msg.textContent = "정가를 검색하는 중…";
        try {
          const result = await lookupOfficialPrice(it);
          if (result.found) {
            $("dNewPrice").value = Number(result.price).toLocaleString("ko-KR");
            const note = String(result.note || "").trim();
            const placeNote = String(result.placeNote || "").trim().replace(/\s*[·,]\s*옵션별 가격 확인 필요\s*$/, "");
            if (result.catalog) {
              msg.innerHTML = `<strong>카탈로그 정가 ${esc(fmtKRW(result.price))}</strong> · ${esc(catalogBasisLabel(result.catalog.basis))} ${esc(formatDate(result.catalog.checked_at))} 확인`;
            } else if (result.estimated) {
              msg.innerHTML = `<strong class="num">${esc(fmtKRW(result.price))}</strong> · <strong>${esc(note || SEARCH_PRICE_NOTE)}</strong>`
                + (placeNote ? ` · ${esc(placeNote)}` : "")
                + " — 마음에 들면 '저장'을 누르세요.";
            } else {
              msg.innerHTML = `<strong>확인됨: ${esc(fmtKRW(result.price))}</strong> — '저장'을 누르면 기록됩니다.`;
            }
            detailSource = result.source || "공식 홈페이지";
          } else {
            msg.innerHTML = `${esc(result.reason || "자동 확인이 어려워요. 직접 입력해 주세요.")} ${result.url ? `<a class="source-link" href="${esc(result.url)}" target="_blank" rel="noopener">공식 사이트 ↗</a>` : ""}`;
            detailSource = "직접 입력";
          }
        } catch (e) {
          msg.textContent = "정가를 검색하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
        } finally {
          lookupBtn.disabled = false;
        }
      });
    }

    const saveBtn = $("btnSavePricePoint");
    if (saveBtn) {
      saveBtn.addEventListener("click", async () => {
        const val = parseNumInput($("dNewPrice").value);
        if (val === null) { showToast("현재 정가를 입력해 주세요."); return; }
        saveBtn.disabled = true;
        try {
          await recordPrice(it, val, (detailSource === "공식 홈페이지" || detailSource === "검색 추정가") ? detailSource : "직접 입력", it.source_url || getBrandInfo(it.brand).home);
          await loadAll();
          renderAll();
          openItemDetail(it.id);
          showToast("정가를 기록했어요.");
        } catch (err) {
          showToast(errorMessage(err));
          saveBtn.disabled = false;
        }
      });
    }
  }

  async function recordPrice(item, price, source, url) {
    const uid = state.user.id;
    const today = todayStr();
    const { error: hErr } = await sb.from("price_history").insert({
      item_id: item.id,
      user_id: uid,
      price: price,
      source: source || "직접 입력",
      source_url: url || null,
      recorded_on: today
    });
    if (hErr) throw hErr;

    const { error: uErr } = await sb.from("items").update({
      current_price: price,
      price_source: source || "직접 입력",
      source_url: url || null,
      last_checked: today
    }).eq("id", item.id);
    if (uErr) throw uErr;
  }

  async function addDocument(item, file, docType) {
    const uid = state.user.id;
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    const ext = isPdf ? "pdf" : "jpg";
    const path = `${uid}/items/${item.id}/docs/${uuid()}.${ext}`;

    let payload = file;
    let contentType = file.type || (isPdf ? "application/pdf" : "image/jpeg");
    if (!isPdf) {
      const dataUrl = await new Promise((resolve) => compressImage(file, 1600, resolve));
      if (dataUrl) { payload = dataUrlToBlob(dataUrl); contentType = "image/jpeg"; }
    }
    await uploadFile(path, payload, contentType);

    const { error } = await sb.from("item_documents").insert({
      item_id: item.id,
      user_id: uid,
      doc_type: docType || "receipt",
      file_path: path,
      note: null
    });
    if (error) throw error;
  }

  /* -------------------------------------------------------------- 제품 폼 */
  /* 사진 먼저 — 새 등록 모드에서는 폼을 접어 두고, 사진을 고르거나
     `사진 없이 직접 입력하기`를 누르면 펼칩니다. 수정 모드는 처음부터 펼침. */
  function setFormMore(open) {
    const more = $("formMore");
    const btn = $("btnFormMore");
    if (!more) return;
    more.classList.toggle("is-open", !!open);
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open && btn) btn.hidden = true;
    if (!open && btn) btn.hidden = false;
  }

  function syncFormMoreMode() {
    const editing = !!($("editItemId") && $("editItemId").value);
    const attached = $("photoAiAttached");
    const hasPhoto = !!(attached && !attached.hidden);
    const scanOpen = !!($("aiResult") && !$("aiResult").hidden);
    if (editing) { setFormMore(true); const b = $("btnFormMore"); if (b) b.hidden = true; return; }
    setFormMore(hasPhoto || scanOpen);
  }

  function resetItemForm() {
    $("editItemId").value = "";
    $("formTitle").textContent = "Add Item";
    $("btnSubmitItem").textContent = "보석함에 등록하기";
    $("btnCancelEdit").style.display = "none";
    $("itemForm").reset();
    setDateField("fPurchaseDate", todayStr());
    $("fBrand").value = "";
    state.formPhotoFile = null;
    state.formPhotoPath = "";
    state.formPhotoPreviewUrl = "";
    clearPendingReceipt();
    state.formSourceType = "미확인";
    state.formLastChecked = "";
    state.formCatalogPrice = null;
    clearPriceEstimate();
    resetAiPanel();
    $("lookupStatus").textContent = "가격을 확인하지 못하면 비워 두세요. 앱은 임의의 가격을 만들지 않습니다.";
    const hint = $("catalogHint");
    if (hint) hint.textContent = CATALOG_HINT;
    renderQuickChips("fBrand", "quickBrandChips");
    updateFormPhotoPreview();
    setFormMore(false);
  }

  function updateFormPhotoPreview() {
    const box = $("fPhotoPreview");
    const attached = $("photoAiAttached");
    const hasPhoto = !!state.formPhotoPreviewUrl;
    if (box) box.innerHTML = hasPhoto ? `<img src="${esc(state.formPhotoPreviewUrl)}" alt="미리보기"/>` : "사진 없음";
    // 사진이 없을 때는 버튼 두 개만 — 미리보기와 안내 문구는 사진이 있을 때만 보인다.
    if (attached) attached.hidden = !hasPhoto;
    /* 사진이 붙는 순간 아래 폼이 함께 펼쳐집니다 (새 등록 모드에서만). */
    if (hasPhoto && !$("editItemId").value) setFormMore(true);

    const note = $("aiScanNote");
    const hasNewPhoto = !!state.formPhotoFile;
    if (note) {
      note.textContent = state.pendingReceiptFile
        ? "영수증은 '영수증 · 보증서 보관함'에 따로 저장됩니다."
        : hasNewPhoto
          ? "사진은 등록 폼에 함께 저장됩니다. AI 결과가 나오면 후보에서 골라 주세요."
          : "저장된 사진입니다. 새 사진을 올리면 AI가 다시 인식합니다.";
    }
  }

  function startEditItem(id) {
    const it = state.items.find((x) => x.id === id);
    if (!it) return;
    closeModal("detailModal");
    switchTab("add");

    $("editItemId").value = it.id;
    setFormMore(true);
    $("formTitle").textContent = "Edit Item";
    $("btnSubmitItem").textContent = "수정 저장하기";
    $("btnCancelEdit").style.display = "inline-flex";

    $("fBrand").value = it.brand || "";
    $("fName").value = it.name || "";
    $("fSpec").value = it.spec || "";
    setDateField("fPurchaseDate", String(it.purchase_date || "").slice(0, 10) || todayStr());
    $("fPurchasePrice").value = it.purchase_price != null ? Number(it.purchase_price).toLocaleString("ko-KR") : "";
    $("fCurrentPrice").value = it.current_price != null ? Number(it.current_price).toLocaleString("ko-KR") : "";
    $("fSourceUrl").value = it.source_url || "";
    $("fPurchasePlace").value = it.purchase_place || "";
    $("fMemo").value = it.memo || "";

    state.formPhotoFile = null;
    state.formPhotoPath = it.photo_path || "";
    state.formPhotoPreviewUrl = photoUrl(it.photo_path) || "";
    clearPendingReceipt();
    state.formSourceType = it.price_source || "미확인";
    state.formLastChecked = it.last_checked || "";
    state.formCatalogPrice = null;
    state.formEstimatePrice = it.price_source === "검색 추정가" ? Number(it.current_price) || null : null;
    state.formEstimateNote = "";
    showPriceEstimateBadge(state.formEstimatePrice !== null, state.formEstimateNote);
    resetAiPanel();
    const editHint = $("catalogHint");
    if (editHint) editHint.textContent = CATALOG_HINT;
    updateFormPhotoPreview();
    renderQuickChips("fBrand", "quickBrandChips");
  }

  async function submitItemForm(e) {
    e.preventDefault();
    const uid = state.user.id;
    const editId = $("editItemId").value;
    const brand = $("fBrand").value.trim();
    const name = $("fName").value.trim();
    const purchasePrice = parseNumInput($("fPurchasePrice").value);
    const currentPrice = parseNumInput($("fCurrentPrice").value);

    if (!brand) { showToast("브랜드를 입력해 주세요."); return; }
    if (!name) { showToast("제품명을 입력해 주세요."); return; }
    if (!dateFieldIso("fPurchaseDate")) { showToast("구매일을 선택해 주세요."); return; }
    if (purchasePrice === null) { showToast("구매가격을 입력해 주세요."); return; }

    const btn = $("btnSubmitItem");
    btn.disabled = true;
    btn.textContent = editId ? "저장 중…" : "등록 중…";

    try {
      const payload = {
        brand: brand,
        name: name,
        spec: $("fSpec").value.trim() || null,
        purchase_date: dateFieldIso("fPurchaseDate") || todayStr(),
        purchase_price: purchasePrice,
        current_price: currentPrice,
        purchase_place: $("fPurchasePlace").value.trim() || null,
        memo: $("fMemo").value.trim() || null,
        price_source: currentPrice !== null
          ? (state.formSourceType === "공식 홈페이지" || state.formSourceType === "검색 추정가"
            ? state.formSourceType : "직접 입력")
          : "미확인",
        source_url: $("fSourceUrl").value.trim() || getBrandInfo(brand).home || null,
        last_checked: currentPrice !== null ? (state.formLastChecked || todayStr()) : null
      };

      let itemId = editId;
      let showcasePhotoChanged = false;
      const oldItem = editId ? state.items.find((x) => x.id === editId) : null;

      if (editId) {
        const { error } = await sb.from("items").update(payload).eq("id", editId);
        if (error) throw error;
      } else {
        const { data, error } = await sb.from("items").insert({ ...payload, user_id: uid }).select("id").single();
        if (error) throw error;
        itemId = data.id;
      }

      // 사진 업로드 (새 파일을 고른 경우에만)
      if (state.formPhotoFile) {
        try {
          const oldPhotoUrl = (oldItem && photoUrl(oldItem.photo_path)) || photoUrl(state.formPhotoPath) || "";
          const path = `${uid}/items/${itemId}/cover.jpg`;
          const dataUrl = await new Promise((resolve) => compressImage(state.formPhotoFile, 1600, resolve));
          const blob = dataUrl ? dataUrlToBlob(dataUrl) : state.formPhotoFile;
          await uploadFile(path, blob, dataUrl ? "image/jpeg" : (state.formPhotoFile.type || "image/jpeg"));
          const { error } = await sb.from("items").update({ photo_path: path }).eq("id", itemId);
          if (error) throw error;
          showcasePhotoChanged = true;
          /* 사진이 바뀌면 지난 AI 누끼는 지우고, 화보에서 새 사진으로 다시 만듭니다.
             cover.jpg·cutout.png 모두 같은 경로를 덮어쓰므로, 서명 URL(state.urls)·저장 누끼
             표시(state.cutouts)·메모리 누끼 캐시(cutCache: 옛 사진 주소·옛 누끼 주소·cut:id)를
             전부 비우고, 화보를 그리던 서명(state.vaultSceneSig)도 새로 그리게 합니다. */
          const cp = cutoutPath(itemId);
          const oldCutUrl = state.cutouts[cp] || "";
          [oldPhotoUrl, photoUrl(oldItem && oldItem.photo_path), photoUrl(path)].forEach((u) => {
            if (u) cutCache.delete(u);
          });
          if (oldCutUrl) cutCache.delete(oldCutUrl);
          cutCache.delete(`cut:${itemId}`);
          cutCache.delete(path);
          aiCutTried.delete(itemId);
          aiCutJobs.delete(itemId);
          cutGen.set(itemId, (cutGen.get(itemId) || 0) + 1);   /* 진행 중이던 옛 누끼 응답을 무효화 */
          delete state.urls[path];
          delete state.urls[cp];
          delete state.cutouts[cp];
          state.photoRev[itemId] = Date.now();
          /* Storage 삭제가 실패하거나 CDN 에 옛 파일이 잠시 남아도,
             새 누끼를 저장할 때까지는 옛 누끼를 쓰지 않도록 표시를 남깁니다. */
          markCutStale(itemId);
          const removed = await removePaths([cp]);
          if (!removed) console.warn("cutout remove failed — stale marker keeps regeneration", cp);
        } catch (photoErr) {
          showToast("제품은 저장됐지만 사진은 올리지 못했어요. 다시 시도해 주세요.");
        }
      } else if (editId && oldItem && state.formPhotoPath !== oldItem.photo_path) {
        await sb.from("items").update({ photo_path: state.formPhotoPath || null }).eq("id", itemId);
        if (!state.formPhotoPath && oldItem.photo_path) await removePaths([oldItem.photo_path, cutoutPath(itemId)]);
        showcasePhotoChanged = true;
      }

      // AI가 영수증으로 읽어 대기시킨 사진은 보관함(item_documents)에 저장합니다.
      if (state.pendingReceiptFile) {
        try {
          await addDocument({ id: itemId }, state.pendingReceiptFile, "receipt");
          state.pendingReceiptFile = null;
          if (state.pendingReceiptPreviewUrl && state.pendingReceiptPreviewUrl.indexOf("blob:") === 0) {
            URL.revokeObjectURL(state.pendingReceiptPreviewUrl);
          }
          state.pendingReceiptPreviewUrl = "";
          renderPendingReceipt();
        } catch (receiptErr) {
          showToast("제품은 저장됐지만 영수증은 보관함에 넣지 못했어요. 상세 화면에서 다시 올려 주세요.");
        }
      }

      // 새 제품이면 구매 시점과 현재 정가를 이력에 남깁니다.
      if (!editId) {
        await sb.from("price_history").insert({
          item_id: itemId, user_id: uid,
          price: purchasePrice, source: "구매 당시 기록", recorded_on: payload.purchase_date
        });
        if (currentPrice !== null && (currentPrice !== purchasePrice || payload.last_checked !== payload.purchase_date)) {
          await sb.from("price_history").insert({
            item_id: itemId, user_id: uid,
            price: currentPrice, source: payload.price_source,
            source_url: payload.source_url, recorded_on: payload.last_checked || todayStr()
          });
        }
      } else if (oldItem && currentPrice !== null && Number(currentPrice) !== Number(oldItem.current_price)) {
        await sb.from("price_history").insert({
          item_id: itemId, user_id: uid,
          price: currentPrice, source: payload.price_source,
          source_url: payload.source_url, recorded_on: payload.last_checked || todayStr()
        });
      }

      resetItemForm();
      await loadAll();
      state.brandFilter = "전체";
      renderAll();
      switchTab("vault");
      /* 사진이 새로 붙거나 바뀌었으면 공개 중인 자랑하기 사본도 조용히 맞춥니다. */
      if (showcasePhotoChanged) scheduleShowcaseSync();
      showToast(editId ? "수정했어요." : "보석함에 담았어요.");
    } catch (err) {
      showToast(errorMessage(err));
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "수정 저장하기" : "보석함에 등록하기";
    }
  }

  async function deleteItem(id) {
    const it = state.items.find((x) => x.id === id);
    if (!it) return;
    askConfirm({
      title: "제품 삭제",
      body: `<strong>${esc(it.brand)} ${esc(it.name)}</strong>을(를) 보석함에서 뺄까요?<br/>사진과 영수증·보증서도 함께 삭제되며 되돌릴 수 없어요.`,
      okLabel: "삭제",
      onOk: async () => {
        const paths = [it.photo_path, cutoutPath(id), ...state.docs.filter((d) => d.item_id === id).map((d) => d.file_path)];
        const { error } = await sb.from("items").delete().eq("id", id);
        if (error) throw error;
        await removePaths(paths);
        closeModal("detailModal");
        await loadAll();
        renderAll();
        scheduleShowcaseSync();
        showToast("삭제했어요.");
      }
    });
  }

  /* ---------------------------------------------------------- 위시리스트 */
  async function addWishlist(e) {
    e.preventDefault();
    const uid = state.user.id;
    const brand = $("wBrand").value.trim();
    const name = $("wName").value.trim();
    if (!brand || !name) return;

    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.textContent = "담는 중…"; }
    try {
      const { data, error } = await sb.from("wishlist").insert({
        user_id: uid,
        brand: brand,
        name: name,
        spec: $("wSpec").value.trim() || null,
        alert_enabled: true
      }).select("id").single();
      if (error) throw error;

      if (state.wishPhotoFile) {
        const path = `${uid}/wishlist/${data.id}.jpg`;
        const dataUrl = await new Promise((resolve) => compressImage(state.wishPhotoFile, 1200, resolve));
        const blob = dataUrl ? dataUrlToBlob(dataUrl) : state.wishPhotoFile;
        await uploadFile(path, blob, dataUrl ? "image/jpeg" : (state.wishPhotoFile.type || "image/jpeg"));
        await sb.from("wishlist").update({ photo_path: path }).eq("id", data.id);
      }

      $("wishForm").reset();
      state.wishPhotoFile = null;
      $("wPhotoPreview").textContent = "사진 없음";
      renderQuickChips("wBrand", "quickWishBrandChips");
      closeModal("wishModal");
      await loadAll();
      renderAll();
      showToast("위시리스트에 담았어요.");
    } catch (err) {
      showToast(errorMessage(err));
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "위시리스트에 담기"; }
    }
  }

  async function deleteWish(id) {
    try {
      const w = state.wishlist.find((x) => x.id === id);
      const { error } = await sb.from("wishlist").delete().eq("id", id);
      if (error) throw error;
      if (w && w.photo_path) await removePaths([w.photo_path]);
      await loadAll();
      renderAll();
      closeModal("wishDetailModal");
      showToast("삭제했어요.");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  function openPurchaseModal(id) {
    const w = state.wishlist.find((x) => x.id === id);
    if (!w) return;
    state.purchaseWishId = id;
    closeModal("wishDetailModal");
    $("purchaseItemName").textContent = `${w.brand} · ${w.name}`;
    setDateField("pPurchaseDate", todayStr());
    $("pPurchasePrice").value = "";
    $("pPurchasePlace").value = "";
    openModal("purchaseModal");
    setTimeout(() => $("pPurchasePrice").focus(), 200);
  }

  async function completePurchase(e) {
    e.preventDefault();
    const uid = state.user.id;
    const id = state.purchaseWishId;
    const w = state.wishlist.find((x) => x.id === id);
    if (!w) return;
    const price = parseNumInput($("pPurchasePrice").value);
    if (!dateFieldIso("pPurchaseDate")) { showToast("구매일을 선택해 주세요."); return; }
    if (price === null) { showToast("구매가격을 입력해 주세요."); return; }

    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.textContent = "옮기는 중…"; }
    try {
      const payload = {
        user_id: uid,
        brand: w.brand,
        name: w.name,
        spec: w.spec || null,
        purchase_date: dateFieldIso("pPurchaseDate") || todayStr(),
        purchase_price: price,
        purchase_place: $("pPurchasePlace").value.trim() || null,
        photo_path: w.photo_path || null,
        price_source: "미확인"
      };
      const { data, error } = await sb.from("items").insert(payload).select("id").single();
      if (error) throw error;

      await sb.from("price_history").insert({
        item_id: data.id, user_id: uid, price: price,
        source: "위시리스트에서 구매 등록", recorded_on: payload.purchase_date
      });

      const { error: delErr } = await sb.from("wishlist").delete().eq("id", id);
      if (delErr) throw delErr;

      closeModal("purchaseModal");
      await loadAll();
      state.brandFilter = "전체";
      renderAll();
      switchTab("vault");
      showToast("보석함으로 옮겼어요.");
    } catch (err) {
      showToast(errorMessage(err));
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "보석함으로 옮기기"; }
    }
  }

  /* ------------------------------------------------------------ 브랜드 자동완성 */
  function renderQuickChips(inputId, chipsId) {
    const wrap = $(chipsId);
    if (!wrap) return;
    const current = ($(inputId) && $(inputId).value.trim()) || "";
    wrap.innerHTML = QUICK_BRANDS.map((b) => `
      <button type="button" class="chip ${current === b ? "active" : ""}" data-quick-brand="${esc(b)}" data-target="${esc(inputId)}">${esc(b)}</button>
    `).join("");
  }

  /* ------------------------------------------------------ 카탈로그 자동완성 */
  const normText = (v) => String(v || "").toLowerCase().replace(/\s+/g, "");

  /* ---------------------------------------------------- 공통 정가 DB (v8)
     Supabase public.catalog_items 가 있으면 앱의 카탈로그를 DB 값으로 바꿉니다.
     관리자가 숫자 하나만 고쳐도, 이미 설치된 모든 사용자의 보석함·위시리스트에
     다음 실행 때 반영됩니다. 표가 없으면 번들 catalog.js 를 그대로 씁니다. */
  function mapDbCatalogRow(r) {
    return {
      id: String(r.id || ""),
      brand: String(r.brand || ""),
      en: String(r.en || ""),
      name: String(r.name || ""),
      spec: String(r.spec || ""),
      current_price: Number(r.current_price) || 0,
      checked_at: r.checked_at ? String(r.checked_at).slice(0, 10) : "",
      category: String(r.category || ""),
      basis: String(r.basis || ""),
      source: String(r.source || "")
    };
  }

  function replaceCatalog(rows) {
    const list = (rows || []).map(mapDbCatalogRow)
      .filter((r) => r.id && r.brand && r.name && r.current_price > 0);
    if (!list.length) return false;
    list.sort((a, b) => a.brand.localeCompare(b.brand, "ko") || a.name.localeCompare(b.name, "ko"));
    CATALOG.length = 0;
    list.forEach((r) => CATALOG.push(r));
    return true;
  }

  function upsertCatalogRowInMemory(row) {
    const mapped = mapDbCatalogRow(row);
    const i = CATALOG.findIndex((c) => c.id === mapped.id);
    if (i >= 0) CATALOG[i] = mapped;
    else CATALOG.push(mapped);
  }

  async function loadCatalogFromDb() {
    if (!sb) return false;
    try {
      const { data, error } = await sb.from("catalog_items")
        .select("id,brand,en,name,spec,current_price,checked_at,category,basis,source")
        .limit(2000);
      if (error || !Array.isArray(data) || !data.length) return false;
      return replaceCatalog(data);
    } catch (e) {
      return false;
    }
  }

  /* DB 정가가 번들/직접 입력 값과 달라졌으면 내 보석함 가격을 최신 정가로 맞춥니다.
     · 카탈로그에서 온 가격(price_source = '공식 홈페이지')만 자동 동기화합니다.
       직접 입력했거나 검색 추정가인 가격은 지선님이 고른 값이므로 건드리지 않습니다. */
  async function syncCatalogPrices() {
    if (!state.user) return 0;
    const targets = [];
    state.items.forEach((it) => {
      if (it.current_price === null || it.current_price === undefined) return;
      if (it.price_source !== "공식 홈페이지") return;
      const hit = findCatalogMatch(it.brand, it.name, it.spec);
      if (!hit) return;
      if (Number(hit.current_price) === Number(it.current_price)) return;
      targets.push({ it, hit });
    });

    let changed = 0;
    for (const { it, hit } of targets) {
      const price = Number(hit.current_price);
      const day = hit.checked_at || todayStr();
      try {
        const { error } = await sb.from("items").update({
          current_price: price,
          price_source: "공식 홈페이지",
          source_url: hit.source || it.source_url || null,
          last_checked: day
        }).eq("id", it.id);
        if (error) continue;

        const already = state.history.some((h) => h.item_id === it.id
          && Number(h.price) === price && String(h.recorded_on || "").slice(0, 10) === day);
        if (!already) {
          await sb.from("price_history").insert({
            item_id: it.id, user_id: state.user.id, price: price,
            source: "공식 홈페이지", source_url: hit.source || null, recorded_on: day
          });
        }
        changed += 1;
      } catch (e) { /* 한 건이 실패해도 나머지는 계속 */ }
    }

    // 위시리스트에 저장해 둔 정가('정가 확인 → 이 정가 저장')도 카탈로그를 따라갑니다.
    if (state.wishPriceSupported) {
      for (const w of state.wishlist) {
        if (w.current_price === null || w.current_price === undefined) continue;
        if (w.price_source !== "공식 홈페이지") continue;
        const hit = findCatalogMatch(w.brand, w.name, w.spec);
        if (!hit || Number(hit.current_price) === Number(w.current_price)) continue;
        try {
          const { error } = await sb.from("wishlist").update({
            current_price: Number(hit.current_price),
            price_source: "공식 홈페이지",
            source_url: hit.source || w.source_url || null,
            last_checked: hit.checked_at || todayStr()
          }).eq("id", w.id);
          if (!error) changed += 1;
        } catch (e) { /* 계속 */ }
      }
    }
    return changed;
  }

  /* 관리자 판별 — worthique_admins 에 본인 이메일이 있으면 관리자 */
  async function refreshAdminState() {
    state.isAdmin = false;
    const email = String((state.user && state.user.email) || "").toLowerCase();
    let decided = false;
    if (sb && email) {
      try {
        const { data, error } = await sb.from("worthique_admins").select("email").limit(5);
        if (!error && Array.isArray(data)) {
          decided = true;
          state.isAdmin = data.some((r) => String(r.email || "").toLowerCase() === email);
        }
      } catch (e) { state.isAdmin = false; }
    }
    /* 관리자로 확인된 기기는 이 기기의 방문을 집계에서 뺍니다.
       (저장해 두므로, 로그인 전 첫 화면을 열어도 세지 않습니다.)
       관리자가 아닌 계정으로 확인되면 표시를 지워 그 기기는 다시 셉니다. */
    if (state.isAdmin) setVisitExcluded(true);
    else if (decided) setVisitExcluded(false);
    updateAdminUi();
    return state.isAdmin;
  }

  function updateAdminUi() {
    const btn = $("btnCatalogAdmin");
    if (btn) btn.hidden = !state.isAdmin;
    const card = $("catalogAdminCard");
    if (card) card.hidden = !state.isAdmin;
    const visitorCard = $("visitorCard");
    if (visitorCard) visitorCard.hidden = !state.isAdmin;
    const excludeNote = $("visitorExcludeNote");
    if (excludeNote) excludeNote.hidden = !visitExcluded();
    /* 관리자 계정이면 설정 → 방문자의 오늘·누적 숫자를 한 번 자동으로 채웁니다. */
    if (state.isAdmin && !state.visitorShown) {
      state.visitorShown = true;
      loadVisitorStats();
    }
  }

  /* ---------------------------------------------- 방문자 집계 (설정 → 방문자)
     계정도 토큰도 없이 쓰는 무료 카운터 abacus.jasoncameron.dev 를 씁니다.
     페이지가 열릴 때마다 누적은 '기기당 한 번', 오늘은 '기기당 하루 한 번'만 세므로
     단순 방문자 수가 되고, 로그인하지 않은 방문도 그대로 세어집니다.
       누적 → 키 visitors-total / 오늘 → 키 visitors-YYYYMMDD
     조회에 실패하면 마지막으로 본 숫자를 그대로 보여 줍니다(집계는 계속됨). */
  const VISIT_API = "https://abacus.jasoncameron.dev";
  const VISIT_NS = "worthique-github-io";
  const VISIT_TOTAL_KEY = "visitors-total";
  const VISIT_LS_COUNTED = "wq_visit_counted";   // 오늘 셈을 마친 날짜
  const VISIT_LS_SEEN = "wq_visit_seen";         // 누적에 한 번 센 기기 표시
  const VISIT_LS_KNOWN = "wq_visit_known";       // 마지막으로 본 숫자
  const VISIT_LS_MEMBERS = "wq_member_count";    // 마지막으로 확인한 회원 수
  const VISIT_LS_EXCLUDE = "worthique_exclude_visit"; // 관리자 기기 — 내 방문은 세지 않음

  function visitLsGet(key) {
    try { return localStorage.getItem(key) || ""; } catch (e) { return ""; }
  }
  function visitLsSet(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* 저장 못 하면 다음에 다시 셈 */ }
  }

  function visitDayKey() {
    return todayStr().replace(/-/g, "");
  }

  function visitExcluded() {
    return visitLsGet(VISIT_LS_EXCLUDE) === "1";
  }

  /* 관리자 기기 표시를 켜고 끕니다. 설정 → 방문자 카드의 작은 안내도 함께 맞춥니다. */
  function setVisitExcluded(on) {
    if (on) visitLsSet(VISIT_LS_EXCLUDE, "1");
    else { try { localStorage.removeItem(VISIT_LS_EXCLUDE); } catch (e) { /* 무시 */ } }
    const note = $("visitorExcludeNote");
    if (note) note.hidden = !on;
  }

  async function visitHit(key) {
    try {
      const r = await fetch(`${VISIT_API}/hit/${VISIT_NS}/${encodeURIComponent(key)}`, {
        cache: "no-store", credentials: "omit"
      });
      if (!r.ok) return null;
      const j = await r.json();
      return j && typeof j.value === "number" ? j.value : null;
    } catch (e) { return null; }
  }

  async function visitGet(key) {
    try {
      const r = await fetch(`${VISIT_API}/get/${VISIT_NS}/${encodeURIComponent(key)}`, {
        cache: "no-store", credentials: "omit"
      });
      if (r.status === 404) return 0;          // 오늘 아직 아무도 세지 않음
      if (!r.ok) return null;
      const j = await r.json();
      return j && typeof j.value === "number" ? j.value : null;
    } catch (e) { return null; }
  }

  /* 누적 = 기기당 한 번, 오늘 = 기기당 하루 한 번만 셉니다.
     관리자 기기로 저장된 곳에서는 hit 요청 자체를 보내지 않습니다. */
  function countVisit() {
    if (visitExcluded()) return;
    const today = todayStr();

    if (!visitLsGet(VISIT_LS_SEEN)) {
      visitHit(VISIT_TOTAL_KEY).then((v) => { if (v !== null) visitLsSet(VISIT_LS_SEEN, today); });
    }

    const counted = visitLsGet(VISIT_LS_COUNTED);
    if (counted !== today) {
      visitLsSet(VISIT_LS_COUNTED, today);
      visitHit("visitors-" + visitDayKey()).then((v) => {
        /* 실패하면 표시를 되돌려 다음 방문에 다시 시도합니다. */
        if (v === null) visitLsSet(VISIT_LS_COUNTED, counted);
      });
    }
  }

  function visitNumText(n) {
    return n === null || n === undefined ? "—" : `${Number(n).toLocaleString("ko-KR")}명`;
  }

  /* 회원 수 = 구글 로그인한 총 가입자 수.
     auth.users 는 앱에서 직접 읽을 수 없어서, 관리자만 실행할 수 있는
     SQL 함수 public.worthique_member_count() 를 통해서만 가져옵니다.
     실패하면 마지막으로 확인한 숫자를 그대로 보여 주고, 그것도 없으면 '—'. */
  async function loadMemberCount() {
    if (!sb) return null;
    try {
      const { data, error } = await sb.rpc("worthique_member_count");
      if (error) throw error;
      const n = typeof data === "number" ? data : Number(data);
      if (!Number.isFinite(n)) throw new Error("bad_value");
      try { localStorage.setItem(VISIT_LS_MEMBERS, String(n)); } catch (e) { /* 무시 */ }
      return n;
    } catch (e) {
      const cached = visitLsGet(VISIT_LS_MEMBERS);
      const n = cached === "" ? NaN : Number(cached);
      return Number.isFinite(n) ? n : null;
    }
  }

  async function loadVisitorStats() {
    const [total, day, members] = await Promise.all([
      visitGet(VISIT_TOTAL_KEY),
      visitGet("visitors-" + visitDayKey()),
      loadMemberCount()
    ]);
    let known = null;
    try { known = JSON.parse(localStorage.getItem(VISIT_LS_KNOWN) || "null"); } catch (e) { known = null; }
    const todayV = day === null ? (known && known.day === todayStr() ? known.today : null) : day;
    const totalV = total === null ? (known ? known.total : null) : total;
    const tEl = $("visitorToday");
    const nEl = $("visitorTotal");
    const mEl = $("visitorMembers");
    if (tEl) tEl.textContent = visitNumText(todayV);
    if (nEl) nEl.textContent = visitNumText(totalV);
    if (mEl) mEl.textContent = visitNumText(members);
    if (total !== null || day !== null) {
      try {
        localStorage.setItem(VISIT_LS_KNOWN, JSON.stringify({ total: totalV, today: todayV, day: todayStr() }));
      } catch (e) { /* 무시 */ }
    }
    return { total: totalV, today: todayV, members, live: total !== null || day !== null };
  }

  async function refreshVisitorStats() {
    const r = await loadVisitorStats();
    showToast(r.live ? "방문자·회원 숫자를 새로 읽었어요." : "숫자를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }

  /* 위시리스트에 정가 열이 있는지 — SQL(catalog_migration.sql) 실행 여부를 조용히 확인 */
  async function checkWishlistPriceSupport() {
    state.wishPriceSupported = false;
    if (!sb) return false;
    try {
      const { error } = await sb.from("wishlist").select("id,current_price").limit(1);
      state.wishPriceSupported = !error;
    } catch (e) { state.wishPriceSupported = false; }
    return state.wishPriceSupported;
  }

  /* 공식몰(또는 브랜드 한국 공식 검색) 주소 */
  function officialMallUrl(it) {
    const direct = String((it && it.source_url) || "").trim();
    if (/^https?:\/\//i.test(direct)) return direct;
    if (it) {
      const hit = findCatalogMatch(it.brand, it.name, it.spec);
      if (hit && /^https?:\/\//i.test(hit.source || "")) return hit.source;
    }
    const home = getBrandInfo(it && it.brand).home;
    if (home) return home;
    const q = `${(it && it.brand) || ""} ${(it && it.name) || ""} 공식몰`;
    return "https://www.google.com/search?q=" + encodeURIComponent(q.trim());
  }

  /* ---------------------------------------------- 관리자 — 정가 카탈로그 관리 */
  function catalogWriteError(e) {
    const code = String((e && (e.code || e.status)) || "");
    const msg = String((e && (e.message || e.error_description)) || "");
    if (code === "PGRST205" || /Could not find the table/.test(msg)) {
      return "정가 DB가 아직 없어요. supabase/catalog_migration.sql 을 먼저 실행해 주세요.";
    }
    if (code === "42501" || /row-level security|permission denied/i.test(msg)) {
      return "관리자 이메일이 아직 등록되지 않았어요. worthique_admins 를 확인해 주세요.";
    }
    return "저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
  }

  function openCatalogAdmin() {
    if (!state.isAdmin) { showToast("관리자만 사용할 수 있어요."); return; }
    const search = $("catAdminSearch");
    if (search) search.value = "";
    const addForm = $("catAddForm");
    if (addForm) addForm.hidden = true;
    renderCatalogAdminList();
    openModal("catalogAdminModal");
  }

  function renderCatalogAdminList() {
    const wrap = $("catalogAdminList");
    if (!wrap) return;
    const qEl = $("catAdminSearch");
    const q = normText(qEl ? qEl.value : "");
    const all = CATALOG;
    const found = q
      ? all.filter((it) => normText(it.brand).indexOf(q) >= 0 || normText(it.name).indexOf(q) >= 0
        || normText(it.spec).indexOf(q) >= 0 || normText(it.en).indexOf(q) >= 0)
      : all;
    const list = found.slice(0, 60);

    const meta = $("catalogAdminMeta");
    if (meta) {
      const head = q ? `검색 결과 ${found.length}건 · 전체 ${all.length}종` : `전체 ${all.length}종`;
      meta.textContent = found.length > list.length
        ? `${head} · ${list.length}건만 보임 (검색으로 좁혀 주세요)`
        : `${head} · 브랜드나 모델명으로 찾은 뒤 숫자만 고치면 됩니다.`;
    }

    if (!list.length) {
      wrap.innerHTML = `<div class="card-sub" style="padding:14px 2px;">찾는 모델이 없어요. 아래 <strong>+ 신규 모델 추가</strong>로 넣어 주세요.</div>`;
      return;
    }

    wrap.innerHTML = list.map((it) => `
      <div class="cat-admin-row" data-cat-row="${esc(it.id)}">
        <div class="cat-admin-head">
          <span class="cat-admin-brand">${esc(it.brand)}</span>
          <span class="cat-admin-name">${esc(it.name)}</span>
          ${it.spec ? `<span class="cat-admin-spec">${esc(it.spec)}</span>` : ""}
        </div>
        <div class="cat-admin-fields">
          <label class="cat-field cat-field-price">
            <span>현재 정가</span>
            <input class="form-input num" data-cat-price inputmode="numeric" value="${Number(it.current_price).toLocaleString("ko-KR")}" />
          </label>
          <label class="cat-field">
            <span>확인일</span>
            <input class="form-input num" data-cat-date inputmode="numeric" value="${esc(it.checked_at || "")}" placeholder="2026-12-06" />
          </label>
          <label class="cat-field">
            <span>근거</span>
            <select class="form-select" data-cat-basis>
              ${CATALOG_BASIS_LABELS.map((b) => `<option value="${esc(b)}"${it.basis === b ? " selected" : ""}>${esc(b)}</option>`).join("")}
            </select>
          </label>
          <button class="btn btn-gold btn-sm cat-save" data-cat-save type="button">저장</button>
        </div>
      </div>
    `).join("");

    wrap.querySelectorAll("[data-cat-row]").forEach((row) => {
      const price = row.querySelector("[data-cat-price]");
      attachCommaFormatter(price);
      const btn = row.querySelector("[data-cat-save]");
      if (btn) btn.addEventListener("click", () => saveCatalogRow(row.dataset.catRow, row, btn));
    });
  }

  async function saveCatalogRow(id, row, btn) {
    const cat = CATALOG.find((c) => c.id === id);
    if (!cat) return;
    const price = parseNumInput(row.querySelector("[data-cat-price]").value);
    const date = String(row.querySelector("[data-cat-date]").value || "").trim();
    const basis = row.querySelector("[data-cat-basis]").value;
    if (!price || price <= 0) { showToast("정가를 입력해 주세요."); return; }
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast("확인일은 2026-12-06 형식으로 적어 주세요."); return; }

    btn.disabled = true;
    btn.textContent = "저장 중…";
    try {
      const payload = {
        id: cat.id, brand: cat.brand, en: cat.en || null, name: cat.name, spec: cat.spec || null,
        current_price: price, checked_at: date || cat.checked_at || todayStr(),
        category: cat.category || null, basis: basis, source: cat.source || null,
        updated_by: (state.user && state.user.email) || null
      };
      const { error } = await sb.from("catalog_items").upsert(payload, { onConflict: "id" });
      if (error) throw error;

      if (Number(cat.current_price) !== price || (cat.checked_at || "") !== payload.checked_at) {
        await sb.from("catalog_price_history").insert({
          catalog_id: cat.id, price: price, checked_at: payload.checked_at, basis: basis,
          note: `${Number(cat.current_price).toLocaleString("ko-KR")}원 → ${price.toLocaleString("ko-KR")}원`
        });
      }

      upsertCatalogRowInMemory(payload);
      const synced = await syncCatalogPrices();
      if (synced) await loadAll();
      renderAll();
      renderCatalogAdminList();
      showToast(synced
        ? `저장했어요. 보석함 ${synced}건도 새 정가로 맞췄어요.`
        : "정가를 저장했어요.");
    } catch (e) {
      showToast(catalogWriteError(e));
      btn.disabled = false;
      btn.textContent = "저장";
    }
  }

  function makeCatalogId(brand, name, spec) {
    const info = getBrandInfo(brand);
    const base = [info.en || brand, name, spec || ""].join("-").toLowerCase()
      .replace(/[^a-z0-9가-힣]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    return (base || "catalog-item") + "-" + Date.now().toString(36).slice(-4);
  }

  async function saveNewCatalogItem() {
    const btn = $("btnSaveNewCatalog");
    const brand = $("caBrand").value.trim();
    const name = $("caName").value.trim();
    const spec = $("caSpec").value.trim();
    const price = parseNumInput($("caPrice").value);
    const date = String($("caDate").value || "").trim();
    const basis = $("caBasis").value;
    const source = $("caSource").value.trim();

    if (!brand) { showToast("브랜드를 입력해 주세요."); return; }
    if (!name) { showToast("제품명을 입력해 주세요."); return; }
    if (!price || price <= 0) { showToast("정가를 입력해 주세요."); return; }
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast("확인일은 2026-12-06 형식으로 적어 주세요."); return; }

    const payload = {
      id: makeCatalogId(brand, name, spec), brand: brand, en: null, name: name,
      spec: spec || null, current_price: price, checked_at: date || todayStr(),
      category: null, basis: basis, source: source || null,
      updated_by: (state.user && state.user.email) || null
    };
    if (btn) { btn.disabled = true; btn.textContent = "저장 중…"; }
    try {
      const { error } = await sb.from("catalog_items").upsert(payload, { onConflict: "id" });
      if (error) throw error;
      await sb.from("catalog_price_history").insert({
        catalog_id: payload.id, price: price, checked_at: payload.checked_at,
        basis: basis, note: "신규 모델 등록"
      });
      upsertCatalogRowInMemory(payload);
      ["caBrand", "caName", "caSpec", "caPrice", "caDate", "caSource"].forEach((k) => { if ($(k)) $(k).value = ""; });
      $("catAddForm").hidden = true;
      renderCatalogAdminList();
      showToast("새 모델을 카탈로그에 넣었어요.");
    } catch (e) {
      showToast(catalogWriteError(e));
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "새 모델 저장"; }
    }
  }

  function catalogBasisLabel(basis) {
    if (basis === "공식몰") return "공식 온라인 스토어";
    if (basis === "보도") return "공식 가격 보도";
    if (basis === "매장가") return "공식 매장가";
    if (basis === "가이드") return "공식가 가이드";
    return basis || "공식";
  }

  function catalogForBrand(brand) {
    const bk = normText(brand);
    if (!bk) return [];
    const info = BRANDS.find((b) => b.name === brand);
    const aliases = [normText(brand)];
    if (info && info.en) aliases.push(normText(info.en));
    return CATALOG.filter((it) => {
      const ib = normText(it.brand);
      const ien = normText(it.en);
      return aliases.some((a) => a && (ib === a || ib.indexOf(a) >= 0 || a.indexOf(ib) >= 0 || (ien && ien.indexOf(a) >= 0)));
    });
  }

  // 카탈로그(확인된 공식 정가)에서 같은 제품을 찾습니다. 스펙까지 보고 고릅니다.
  function findCatalogMatch(brand, name, spec) {
    if (!brand || !name) return null;
    const byBrand = catalogForBrand(brand);
    const pool = byBrand.length ? byBrand : CATALOG;
    const nq = normText(name);
    if (!nq) return null;
    const specText = String(spec || "");
    const specTokens = specText.toLowerCase().split(/[^\w가-힣]+/).filter((t) => t.length >= 2);

    let best = null;
    pool.forEach((it) => {
      const iname = normText(it.name);
      if (!iname) return;
      let score = 0;
      if (iname === nq) score += 6;
      else if (iname.indexOf(nq) >= 0 || nq.indexOf(iname) >= 0) score += 4;
      else return;

      const ispec = String(it.spec || "").toLowerCase();
      if (specTokens.length) {
        score += specTokens.filter((t) => ispec.indexOf(t) >= 0).length * 2;
        ["미니", "스몰", "미디엄", "클래식", "라지", "점보"].forEach((w) => {
          if ((specText.indexOf(w) >= 0) !== (ispec.indexOf(w) >= 0)) score -= 1;
        });
      }
      if (!best || score > best.score) best = { item: it, score: score };
    });
    return best ? best.item : null;
  }

  function searchCatalog(query, brand) {
    const q = normText(query);
    const byBrand = catalogForBrand(brand);
    const pool = byBrand.length ? byBrand : CATALOG;
    if (!q) return pool.slice(0, 20);
    const scored = [];
    pool.forEach((it) => {
      const name = normText(it.name);
      const spec = normText(it.spec);
      const en = normText(it.en);
      const ib = normText(it.brand);
      let score = -1;
      if (name.indexOf(q) === 0) score = 0;
      else if (name.indexOf(q) >= 0) score = 1;
      else if (spec.indexOf(q) >= 0) score = 2;
      else if (en.indexOf(q) >= 0 || ib.indexOf(q) >= 0) score = 3;
      else if (normText(it.category).indexOf(q) >= 0) score = 4;
      if (score >= 0) scored.push({ it, score });
    });
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, 20).map((x) => x.it);
  }

  function renderProductSuggest(listEl, items, onPick) {
    if (!items.length) {
      listEl.innerHTML = `<div class="suggest-item product-suggest-item">
        <span class="psi-empty">카탈로그에 없는 제품이에요. 제품명을 그대로 적으면 됩니다.</span>
      </div>`;
      listEl.classList.add("open");
      return;
    }
    listEl.innerHTML = items.map((it) => `
      <div class="suggest-item product-suggest-item" data-cat-id="${esc(it.id)}">
        <span class="psi-main">
          <span class="psi-name">${esc(it.name)}</span>
          <span class="psi-spec">${esc(it.brand)} · ${esc(it.spec)}</span>
        </span>
        <span class="psi-price num">${withUnits(`${Number(it.current_price).toLocaleString("ko-KR")}원`)}</span>
      </div>
    `).join("");
    listEl.classList.add("open");
    listEl.querySelectorAll("[data-cat-id]").forEach((el) => {
      const item = items.find((x) => x.id === el.dataset.catId);
      if (!item) return;
      el.addEventListener("pointerdown", (ev) => {
        // 마우스로 누를 때 입력란 포커스를 잃지 않게 (터치 스크롤은 그대로 둔다)
        if (ev.pointerType === "mouse") ev.preventDefault();
      });
      el.addEventListener("click", () => {
        onPick(item);
        listEl.classList.remove("open");
      });
    });
  }

  function bindProductSuggest(nameInputId, brandInputId, listId, onPick) {
    const input = $(nameInputId);
    const listEl = $(listId);
    if (!input || !listEl) return;
    let current = [];

    function refresh() {
      const brand = $(brandInputId) ? $(brandInputId).value : "";
      current = searchCatalog(input.value, brand);
      renderProductSuggest(listEl, current, onPick);
    }

    input.addEventListener("focus", refresh);
    input.addEventListener("input", refresh);
    input.addEventListener("blur", () => setTimeout(() => listEl.classList.remove("open"), 220));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { listEl.classList.remove("open"); return; }
      if (e.key === "Enter" && listEl.classList.contains("open") && current.length) {
        e.preventDefault();
        onPick(current[0]);
        listEl.classList.remove("open");
      }
    });
  }

  function applyCatalogToItemForm(item) {
    $("fBrand").value = item.brand;
    $("fName").value = item.name;
    $("fSpec").value = item.spec;
    $("fCurrentPrice").value = Number(item.current_price).toLocaleString("ko-KR");
    state.formSourceType = "공식 홈페이지";
    state.formLastChecked = item.checked_at;
    state.formCatalogPrice = Number(item.current_price);
    clearPriceEstimate();

    const home = getBrandInfo(item.brand).home || item.source || "";
    if (home && !$("fSourceUrl").value.trim()) $("fSourceUrl").value = home;

    $("lookupStatus").innerHTML =
      `<strong class="up">카탈로그 정가 ${esc(fmtKRW(item.current_price))}</strong> · ` +
      `${esc(catalogBasisLabel(item.basis))} ${esc(formatDate(item.checked_at))} 확인`;

    const hint = $("catalogHint");
    if (hint) hint.textContent = "카탈로그 정가를 채웠어요. 다르면 직접 고쳐 주세요.";
    renderQuickChips("fBrand", "quickBrandChips");
    showToast("카탈로그에서 불러왔어요.");
  }

  function applyCatalogToWishForm(item) {
    $("wBrand").value = item.brand;
    $("wName").value = item.name;
    $("wSpec").value = item.spec;
    renderQuickChips("wBrand", "quickWishBrandChips");
    showToast("카탈로그에서 불러왔어요.");
  }

  function bindBrandSuggest(inputId, listId, chipsId) {
    const input = $(inputId);
    const listEl = $(listId);
    if (!input || !listEl) return;

    function markChips() {
      const val = input.value.trim();
      $(chipsId).querySelectorAll(".chip").forEach((c) => {
        c.classList.toggle("active", c.dataset.quickBrand === val);
      });
    }

    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      if (!q) { listEl.classList.remove("open"); markChips(); return; }
      const matches = BRANDS
        .filter((b) => b.name.toLowerCase().includes(q) || b.en.toLowerCase().includes(q))
        .slice(0, 8);
      if (!matches.length) {
        listEl.innerHTML = `<div class="suggest-item" data-pick="${esc(input.value.trim())}">
          <span><strong>${esc(input.value.trim())}</strong> 직접 입력</span><span class="card-sub">새 브랜드</span>
        </div>`;
      } else {
        listEl.innerHTML = matches.map((b) => `
          <div class="suggest-item" data-pick="${esc(b.name)}">
            <strong>${esc(b.name)}</strong><span class="card-sub">${esc(b.en)}</span>
          </div>
        `).join("");
      }
      listEl.classList.add("open");
      listEl.querySelectorAll(".suggest-item").forEach((el) => {
        el.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          input.value = el.dataset.pick;
          listEl.classList.remove("open");
          markChips();
        });
        el.addEventListener("touchstart", () => {
          input.value = el.dataset.pick;
          listEl.classList.remove("open");
          markChips();
        }, { passive: true });
      });
      markChips();
    });

    input.addEventListener("blur", () => setTimeout(() => listEl.classList.remove("open"), 180));
  }

  /* -------------------------------------------------------------- 백업/계정 */
  async function exportBackup() {
    const uid = state.user.id;
    const backup = {
      app: "워티크",
      version: CFG.APP_VERSION || "0.1.0",
      exported_at: new Date().toISOString(),
      user: { id: uid, email: state.user.email },
      profile: state.profile,
      items: state.items,
      item_documents: state.docs,
      wishlist: state.wishlist,
      price_history: state.history,
      note: "사진 파일은 백업에 포함되지 않습니다. 사진은 앱의 보석함에서 확인해 주세요."
    };
    const json = JSON.stringify(backup, null, 2);
    const filename = `worthique-backup-${todayStr()}.json`;
    const blob = new Blob([json], { type: "application/json" });

    $("exportBody").innerHTML = `
      <p style="margin:0 0 10px;">보석함의 모든 기록을 JSON 파일로 내려받습니다. 사진 파일은 포함되지 않습니다.</p>
      <div class="card-sub" style="margin-bottom:12px;">항목 ${state.items.length}점 · 위시리스트 ${state.wishlist.length}개 · 서류 ${state.docs.length}장</div>
      <div id="exportActions" style="display:flex; flex-direction:column; gap:8px;">
        <button class="btn btn-primary" id="btnDoExport" type="button">파일로 저장 / 공유</button>
        <button class="btn btn-outline" id="btnCopyExport" type="button">JSON 복사</button>
      </div>
      <div id="exportResult" class="card-sub" style="margin-top:10px;"></div>
    `;
    openModal("exportModal");

    $("btnDoExport").addEventListener("click", async () => {
      try {
        const file = new File([blob], filename, { type: "application/json" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: "워티크 백업" });
          $("exportResult").textContent = "공유 시트로 내보냈어요.";
          return;
        }
      } catch (e) { /* 공유 취소 → 다운로드 시도 */ }

      try {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        $("exportResult").textContent = "다운로드를 시작했어요. 저장되지 않으면 아래 'JSON 복사'를 이용해 주세요.";
      } catch (e) {
        $("exportResult").textContent = "이 기기에서는 파일 저장이 지원되지 않아요. 'JSON 복사'를 이용해 주세요.";
      }
    });

    $("btnCopyExport").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(json);
        $("exportResult").textContent = "JSON을 복사했어요. 메모·메일 등에 붙여 넣어 보관하세요.";
      } catch (e) {
        $("exportResult").textContent = "복사가 차단되었어요. 화면의 파일 저장을 이용해 주세요.";
      }
    });
  }

  async function deleteAccount() {
    askConfirm({
      title: "계정 삭제",
      body: `정말 계정을 삭제할까요?<br/><br/>
        · 보석함의 모든 제품, 위시리스트, 사진, 영수증·보증서가 <strong>즉시</strong> 삭제됩니다.<br/>
        · 되돌릴 수 없습니다.<br/><br/>
        필요하면 먼저 <strong>데이터 백업(JSON)</strong>을 받아 두세요.`,
      okLabel: "계정 삭제",
      onOk: async () => {
        const { error } = await sb.rpc("delete_my_account");
        if (error) throw error;
        await clearPushToken();
        try { await sb.auth.signOut(); } catch (e) {}
        state.user = null;
        state.profile = null;
        state.items = [];
        state.wishlist = [];
        state.docs = [];
        state.history = [];
        state.urls = {};
        showAuth();
        showToast("계정과 데이터를 삭제했어요.");
      }
    });
  }

  async function lookupOfficialPrice(item) {
    const brandHome = getBrandInfo(item.brand).home;
    const url = item.source_url || brandHome;
    const name = String(item.name || "").trim();
    const guide = "공식 홈페이지에서 직접 확인해 주세요.";
    const unpublishedReason =
      "공식몰에 가격을 공개하지 않는 품목이거나 모델명이 달라 검색되지 않았어요. " + guide;

    // 카탈로그(134종, 확인된 정가)에 있으면 검색하지 않고 그 가격을 그대로 씁니다.
    const catalogHit = findCatalogMatch(item.brand, name, item.spec);
    if (catalogHit) {
      return {
        found: true,
        price: Number(catalogHit.current_price),
        source: "공식 홈페이지",
        estimated: false,
        catalog: catalogHit,
        url: catalogHit.source || url
      };
    }

    // 1) AI 정가 검색 — identify-item Edge Function 의 구글 검색 그라우딩
    const endpoint = aiEndpoint();
    if (endpoint && name) {
      let aiAnswered = false;
      try {
        const { data } = await sb.auth.getSession();
        const token = (data && data.session && data.session.access_token) || "";
        if (token) {
          const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token };
          if (CFG.SUPABASE_ANON_KEY) headers.apikey = CFG.SUPABASE_ANON_KEY;
          const res = await fetch(endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify({ mode: "price", brand: item.brand, name: name, spec: item.spec || "" })
          });
          const data2 = await res.json().catch(() => null);
          if (res.ok && data2) {
            aiAnswered = true;
            const price = Number(data2.price || 0);
            if (data2.found && price > 0) {
              return {
                found: true,
                price: price,
                source: "검색 추정가",
                estimated: true,
                basis: String(data2.basis || ""),
                note: String(data2.note || ""),
                placeNote: String(data2.place_note || ""),
                url: url
              };
            }
            // 못 찾은 이유가 있으면 그대로 보여 줍니다. (예: "공식몰 가격 비공개 품목")
            const placeNote = String(data2.place_note || "").trim();
            const serverReason = String(data2.reason || "").trim();
            const reason = placeNote
              ? (/직접 확인|확인해 주세요/.test(placeNote) ? placeNote : `${placeNote} — ${guide}`)
              : (serverReason || unpublishedReason);
            return { found: false, url: url, reason: reason };
          }
          if (res.status === 429 || res.status >= 500) {
            aiAnswered = true;
            return {
              found: false,
              url: url,
              reason: "정가 검색 서버가 잠시 응답하지 않았어요. 1분 뒤 다시 시도하거나 " + guide
            };
          }
        }
      } catch (e) {
        // 아래 안내로 넘어갑니다.
      }
      if (!aiAnswered) {
        return {
          found: false,
          url: url,
          reason: "정가 검색에 연결하지 못했어요. 잠시 뒤 다시 시도하거나 " + guide
        };
      }
    }

    // 2) 따로 연결한 가격 조회 서버가 있으면 그대로 사용합니다.
    if (!CFG.PRICE_LOOKUP_URL) {
      return {
        found: false,
        url: url,
        reason: name
          ? "자동 가격 확인이 아직 연결되지 않았어요. 공식 홈페이지에서 확인한 뒤 직접 입력해 주세요."
          : "제품명까지 입력하면 AI가 정가를 찾아볼 수 있어요."
      };
    }
    try {
      const res = await fetch(CFG.PRICE_LOOKUP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand: item.brand, name: item.name, spec: item.spec, url: url })
      });
      const data = await res.json();
      if (data && data.found && data.price) {
        return { found: true, price: Number(data.price), source: data.source || "공식 홈페이지", url: data.source_url || url };
      }
      return { found: false, url: data.source_url || url, reason: data.reason || "공식 페이지에서 가격을 찾지 못했어요. 직접 입력해 주세요." };
    } catch (e) {
      return { found: false, url, reason: "가격 확인 서버에 연결하지 못했어요. 직접 입력해 주세요." };
    }
  }

  /* ---------------------------------------------------------------- 탭/이벤트 */
  const TAB_ORDER = ["vault", "showroom", "add", "wish", "settings"];

  // 좌우 스와이프로 탭을 넘기면 안 되는 영역 (가로 스크롤·입력·테마 스위치)
  // 모달은 열려 있을 때만 전체를 막는다.
  // 보석함 화면 안에서는 좌우 밀기가 '내 보석함 ↔ 보석함 구경' 페이지 넘김으로 쓰이므로
  // 탭 전체(카드 아래 빈 여백 포함)를 통째로 비켜 둔다 — 그 손짓은 bindVaultPager 가 받는다.
  const SWIPE_IGNORE = [
    ".chips-scroll", ".brand-chips", ".quick-chips",
    "#tab-vault", "#vaultPager",
    "input", "textarea", "select",
    "[contenteditable='true']", "[contenteditable='']",
    ".theme-switch", "[data-no-swipe]",
    /* 룩북 — 색·종류·제품을 고르는 판 위에서는 탭이 넘어가지 않게 */
    ".sr-row", ".sr-item-row", ".sr-free-grid"
  ].join(",");

  function bindTabSwipe() {
    // 손을 떼는 순간 바로 넘어가는 기준: 30px 이상 + 세로보다 확실히 가로
    const SWIPE_MIN = 30;
    // 손가락을 따라오는 화면 이동량 (작게, 최대 ±36px) — "지금 반응했다"는 느낌만 준다
    const DRAG_RATIO = 0.25;
    const DRAG_MAX = 36;

    let sx = 0;
    let sy = 0;
    let lastX = 0;
    let lastY = 0;
    let tracking = false;
    let axis = null; // null = 미정, "x" = 가로 스와이프, "y" = 세로 스크롤
    let pane = null;
    let dragging = false;

    // 앱 셸이 보이고 모달이 닫혀 있을 때만 스와이프를 인정한다.
    const appVisible = () => {
      const shell = $("appShell");
      if (!shell || shell.classList.contains("hidden")) return false;
      if (document.querySelector(".modal-backdrop.open")) return false;
      return true;
    };

    const nextTab = (dx) => {
      const i = TAB_ORDER.indexOf(state.tab);
      if (i < 0) return null;
      const n = dx < 0 ? i + 1 : i - 1;
      return n >= 0 && n < TAB_ORDER.length ? TAB_ORDER[n] : null;
    };

    // 손을 뗀 뒤 화면을 제자리로 되돌린다 (넘어갈 때는 애니메이션 없이 바로 비운다)
    const releasePane = (animate) => {
      if (!pane) return;
      const el = pane;
      pane = null;
      el.classList.remove("is-dragging");
      if (animate) {
        el.classList.add("is-returning");
        void el.offsetWidth; // 되돌아가는 transition 이 걸리도록 강제 리플로우
        el.style.transform = "";
        window.setTimeout(() => el.classList.remove("is-returning"), 220);
      } else {
        el.classList.remove("is-returning");
        el.style.transform = "";
      }
    };

    // 탭이 비어 있으면 main.container 높이가 화면보다 짧아 손가락이 닿지 않는다.
    // 그래서 문서 전체(헤더·하단 내비 포함)에서 받고, 로그인 화면에서는 위에서 걸러낸다.
    document.addEventListener("touchstart", (e) => {
      tracking = false;
      axis = null;
      dragging = false;
      pane = null;
      if (e.touches.length !== 1 || !appVisible()) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el && el.closest(SWIPE_IGNORE)) return;
      sx = lastX = e.touches[0].clientX;
      sy = lastY = e.touches[0].clientY;
      tracking = true;
    }, { passive: true });

    // 손가락이 움직이는 즉시 방향을 정하고, 가로 스와이프면 화면을 살짝 따라오게 한다.
    document.addEventListener("touchmove", (e) => {
      if (!tracking) return;
      const t = e.touches && e.touches[0];
      if (!t) return;
      lastX = t.clientX;
      lastY = t.clientY;
      const dx = lastX - sx;
      const dy = lastY - sy;
      if (axis === null) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return; // 아직 방향을 정할 만큼 안 움직임
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          axis = "x";
          const target = nextTab(dx);
          if (!target) { axis = null; tracking = false; return; } // 첫/마지막 탭
          pane = document.querySelector(".tab-pane.active");
          if (pane) {
            pane.classList.remove("is-returning");
            pane.classList.add("is-dragging");
            dragging = true;
          }
        } else {
          axis = "y"; // 세로 스크롤 — 손을 뗄 때까지 건드리지 않는다
          return;
        }
      }
      if (axis !== "x" || !dragging || !pane) return;
      const shift = Math.max(-DRAG_MAX, Math.min(DRAG_MAX, dx * DRAG_RATIO));
      pane.style.transform = `translate3d(${shift}px, 0, 0)`;
    }, { passive: true });

    // touchend / touchcancel 모두 같은 판단을 한다. touchcancel 은 changedTouches 가
    // 비어 있을 수 있어 직전 touchmove 좌표(lastX/lastY)로 되짚는다.
    const finishSwipe = (e) => {
      if (!tracking) return;
      tracking = false;
      const ct = e && e.changedTouches && e.changedTouches[0];
      const ex = ct ? ct.clientX : lastX;
      const ey = ct ? ct.clientY : lastY;
      const dx = ex - sx;
      const dy = ey - sy;
      const hit = Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy);
      if (!hit || !appVisible()) { releasePane(dragging); dragging = false; axis = null; return; }
      const target = nextTab(dx);
      releasePane(false);
      dragging = false;
      axis = null;
      if (!target) return;
      switchTab(target, { instantScroll: true });
    };

    document.addEventListener("touchend", finishSwipe, { passive: true });
    document.addEventListener("touchcancel", finishSwipe, { passive: true });
  }

  function switchTab(tab, opts) {
    const from = TAB_ORDER.indexOf(state.tab);
    const to = TAB_ORDER.indexOf(tab);
    /* 보석함 편집 중 다른 탭으로 가면 — 지금까지 놓은 자리 그대로 저장하고 마칩니다. */
    if (jbEditing && tab !== "vault") finishJbEditing();
    /* 하단 '나의 보석함'을 누르면 구경 중이어도 내 보석함으로 돌아옵니다. */
    if (tab === "vault" && sc.pane === "showcase") scSetPane("mine");
    state.tab = tab;
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
    const el = $("tab-" + tab);
    if (el) {
      if (from >= 0 && to >= 0 && from !== to) {
        el.style.setProperty("--tab-slide", `${to > from ? 16 : -16}px`);
      } else {
        el.style.setProperty("--tab-slide", "0px");
      }
      el.classList.add("active");
    }
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    // 스와이프로 넘길 때는 부드러운 스크롤 대신 즉시 맨 위로 — 손맛이 늦게 느껴지지 않게
    if (opts && opts.instantScroll) window.scrollTo(0, 0);
    else window.scrollTo({ top: 0, behavior: "smooth" });
    if (tab === "add" && !$("editItemId").value) {
      renderQuickChips("fBrand", "quickBrandChips");
      /* 새로 등록하러 들어올 때는 늘 사진 박스부터 — 폼은 다시 접어 둡니다. */
      if (!state.formPhotoPreviewUrl) {
        setFormMore(false);
        const moreBtn = $("btnFormMore");
        if (moreBtn) moreBtn.hidden = false;
      }
    }
    /* 룩북은 탭에 상주합니다 — 들어올 때마다 보석함 제품을 다시 맞춥니다. */
    if (tab === "showroom" && window.WorthiqueShowroom && window.WorthiqueShowroom.enter) {
      window.WorthiqueShowroom.enter();
    }
    /* 보석함 탭에 들어올 때마다 황금빛 스파클이 펑 터집니다 — 구경 중이면 피드만 새로 */
    if (tab === "vault") {
      vpSyncHeight(true);
      if (sc.pane === "showcase") { renderShowcase(); scLoad(false); }
      else playBoxReveal();
    }
  }

  function bindUi() {
    bindThemeSwitch();
    bindPhotoAi();
    bindTabSwipe();
    bindDatePicker();

    $("btnGoogleLogin").addEventListener("click", signInWithGoogle);

    document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    $("btnCloseConfirm").addEventListener("click", () => closeModal("confirmModal"));
    $("btnAlerts").addEventListener("click", openNewsModal);
    $("btnCloseNewsModal").addEventListener("click", () => { newsSeenOnOpen = null; closeModal("newsModal"); });

    /* 정가 인상 알림 — 얇은 배너(탭/엔터) → 상세 모달 */
    const paBanner = $("priceAlertBanner");
    if (paBanner) {
      paBanner.addEventListener("click", (e) => {
        if (e.target && e.target.closest && e.target.closest("#btnPriceAlertHide")) return;
        openPriceAlertModal();
      });
      paBanner.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
        e.preventDefault();
        openPriceAlertModal();
      });
    }
    $("btnPriceAlertHide") && $("btnPriceAlertHide").addEventListener("click", (e) => {
      e.stopPropagation();
      hidePriceAlertBanner();
    });
    $("btnClosePriceAlert") && $("btnClosePriceAlert").addEventListener("click", () => closeModal("priceAlertModal"));
    /* 명품 소식 모달 맨 위의 '정가 인상 소식' 줄 → 인상 모달 */
    const newsListEl = $("newsList");
    if (newsListEl) {
      newsListEl.addEventListener("click", (e) => {
        if (!e.target || !e.target.closest || !e.target.closest("[data-open-price-alerts]")) return;
        newsSeenOnOpen = null;
        closeModal("newsModal");
        openPriceAlertModal();
      });
    }
    $("btnConfirmCancel").addEventListener("click", () => closeModal("confirmModal"));
    $("btnCloseDocPreview").addEventListener("click", () => closeModal("docPreviewModal"));
    $("btnCloseExport").addEventListener("click", () => closeModal("exportModal"));
    $("btnCloseLegal").addEventListener("click", () => {
      closeModal("legalModal");
      $("legalFrame").src = "about:blank";
    });
    $("btnCloseWishModal").addEventListener("click", () => closeModal("wishModal"));
    $("btnClosePurchaseModal").addEventListener("click", () => closeModal("purchaseModal"));
    $("btnCloseWishDetail") && $("btnCloseWishDetail").addEventListener("click", () => closeModal("wishDetailModal"));
    $("btnCloseCatalogAdmin") && $("btnCloseCatalogAdmin").addEventListener("click", () => closeModal("catalogAdminModal"));
    $("btnCatalogAdmin") && $("btnCatalogAdmin").addEventListener("click", openCatalogAdmin);
    $("btnVisitorRefresh") && $("btnVisitorRefresh").addEventListener("click", refreshVisitorStats);

    // 관리자 — 정가 카탈로그 관리 모달
    const catSearch = $("catAdminSearch");
    if (catSearch) catSearch.addEventListener("input", renderCatalogAdminList);
    const catAddToggle = $("btnToggleCatalogAdd");
    if (catAddToggle) {
      catAddToggle.addEventListener("click", () => {
        const form = $("catAddForm");
        if (!form) return;
        form.hidden = !form.hidden;
        catAddToggle.textContent = form.hidden ? "+ 신규 모델 추가" : "신규 모델 추가 닫기";
      });
    }
    const saveNewBtn = $("btnSaveNewCatalog");
    if (saveNewBtn) saveNewBtn.addEventListener("click", saveNewCatalogItem);
    attachCommaFormatter($("caPrice"));

    // 모달 바깥을 누르면 닫기
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd && bd.id !== "confirmModal") bd.classList.remove("open");
      });
    });

    // 문서 전체 클릭 위임
    document.addEventListener("click", (e) => {
      const goto = e.target.closest("[data-goto]");
      if (goto) { switchTab(goto.dataset.goto); return; }

      const openItem = e.target.closest("[data-open-item]");
      if (openItem) {
        if (jbEditing) return;          /* 편집 중에는 끌기만 — 감정서는 열지 않습니다 */
        openItemDetail(openItem.dataset.openItem);
        return;
      }

      /* 보석함 구경 — 좋아요를 먼저, 그 밖을 누르면 카드가 열립니다 */
      const scLikeBtn = e.target.closest("[data-sc-like]");
      if (scLikeBtn) {
        e.stopPropagation();
        scToggleLike(scLikeBtn.dataset.scLike);
        return;
      }
      const scCard = e.target.closest("[data-sc-open]");
      if (scCard) {
        scOpen(scCard.dataset.scOpen);
        return;
      }

      const filterBrand = e.target.closest("[data-filter-brand]");
      if (filterBrand) {
        state.brandFilter = filterBrand.dataset.filterBrand;
        switchTab("vault");
        renderVault();
        return;
      }

      const chip = e.target.closest("[data-brand-filter]");
      if (chip) {
        state.brandFilter = chip.dataset.brandFilter;
        renderVault();
        return;
      }

      const quick = e.target.closest("[data-quick-brand]");
      if (quick) {
        const target = $(quick.dataset.target);
        if (target) {
          target.value = quick.dataset.quickBrand;
          target.dispatchEvent(new Event("input"));
          target.focus();
        }
        return;
      }

      const wishMove = e.target.closest("[data-wish-move]");
      if (wishMove) { openPurchaseModal(wishMove.dataset.wishMove); return; }

      const wishDelete = e.target.closest("[data-wish-delete]");
      if (wishDelete) {
        const w = state.wishlist.find((x) => x.id === wishDelete.dataset.wishDelete);
        if (!w) return;
        askConfirm({
          title: "위시리스트에서 빼기",
          body: `<strong>${esc(w.brand)} ${esc(w.name)}</strong>을(를) 위시리스트에서 뺄까요?`,
          okLabel: "빼기",
          onOk: async () => { await deleteWish(w.id); }
        });
        return;
      }

      const openWish = e.target.closest("[data-open-wish]");
      if (openWish) { openWishDetail(openWish.dataset.openWish); return; }

      const docPreview = e.target.closest("[data-doc-preview]");
      if (docPreview) {
        $("docPreviewImg").src = docPreview.dataset.docPreview;
        openModal("docPreviewModal");
        return;
      }

      const docDelete = e.target.closest("[data-doc-delete]");
      if (docDelete) {
        const docId = docDelete.dataset.docDelete;
        const itemId = docDelete.dataset.item;
        askConfirm({
          title: "서류 삭제",
          body: "이 영수증·보증서 사진을 삭제할까요? 되돌릴 수 없어요.",
          okLabel: "삭제",
          onOk: async () => {
            const doc = state.docs.find((d) => d.id === docId);
            const { error } = await sb.from("item_documents").delete().eq("id", docId);
            if (error) throw error;
            if (doc && doc.file_path) await removePaths([doc.file_path]);
            await loadAll();
            renderAll();
            openItemDetail(itemId);
            showToast("삭제했어요.");
          }
        });
        return;
      }

      const editBtn = e.target.closest("[data-edit-item]");
      if (editBtn) { startEditItem(editBtn.dataset.editItem); return; }

      const delBtn = e.target.closest("[data-delete-item]");
      if (delBtn) { deleteItem(delBtn.dataset.deleteItem); return; }

      const legal = e.target.closest("[data-legal]");
      if (legal) {
        e.preventDefault();
        $("legalTitle").textContent = legal.dataset.legal.indexOf("privacy") >= 0 ? "개인정보처리방침" : "이용약관";
        $("legalFrame").src = legal.dataset.legal;
        openModal("legalModal");
        return;
      }

      const closeBtn = e.target.closest("[data-close]");
      if (closeBtn) { closeModal(closeBtn.dataset.close); return; }
    });

    // 키보드 접근
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const t = e.target;
      if (t && t.matches && t.matches("[data-open-item],[data-filter-brand],[data-export],[role='button']")) {
        if (t.getAttribute("role") === "button") { e.preventDefault(); t.click(); }
      }
    });

    // 정렬

    /* 스파클 다시 보기 */
    const boxReopen = $("jewelBoxReopen");
    if (boxReopen) {
      boxReopen.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        playBoxReveal();
      });
    }
    bindJewelEdit();

    /* 보석함 페이지 넘김 — 손으로 밀거나 아래 점을 눌러 내 보석함 ↔ 보석함 구경 */
    bindVaultPager();

    /* 내 보석함 자랑하기 — 켜면 지금 배치를 익명으로 올리고, 끄면 피드에서 내립니다. */
    const scToggleBtn = $("scToggle");
    if (scToggleBtn) {
      scToggleBtn.addEventListener("click", () => {
        if (sc.busy) return;
        const on = scToggleBtn.getAttribute("aria-checked") === "true";
        if (on) scUnpublish(); else scPublish();
      });
    }
    const scRefreshBtn = $("scMineRefresh");
    if (scRefreshBtn) {
      scRefreshBtn.addEventListener("click", () => { if (!sc.busy) scPublish(); });
    }

    /* 익명 닉네임 바꾸기 — 연필을 누르면 그 자리에서 입력칸, 저장하면 기기·계정·피드에 함께 */
    const scNickEditBtn = $("scNickEdit");
    if (scNickEditBtn) scNickEditBtn.addEventListener("click", scNickOpenEdit);
    const scNickCancelBtn = $("scNickCancel");
    if (scNickCancelBtn) scNickCancelBtn.addEventListener("click", scNickCloseEdit);
    const scNickFormEl = $("scNickForm");
    if (scNickFormEl) {
      scNickFormEl.addEventListener("submit", (e) => { e.preventDefault(); scNickCommit(); });
      scNickFormEl.addEventListener("click", (e) => e.stopPropagation());
    }
    const scNickInputEl = $("scNickInput");
    if (scNickInputEl) {
      scNickInputEl.addEventListener("input", () => { if (!$("scNickErr").hidden) scNickError(""); });
      scNickInputEl.addEventListener("keydown", (e) => {
        if (e.key === "Escape" || e.key === "Esc") { e.preventDefault(); scNickCloseEdit(); return; }
        if (e.key !== "Enter") return;
        /* 한글을 조합하는 중의 Enter 는 글자를 확정하는 키입니다. */
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        scNickCommit();
      });
    }

    // 숫자 콤마
    ["fPurchasePrice", "fCurrentPrice", "pPurchasePrice"].forEach((id) => attachCommaFormatter($(id)));

    // 제품 폼 사진 — 새 사진을 골랐을 때만 AI 자동 인식 (bindPhotoAi)
    const firstBtn = $("btnFirstItem");
    if (firstBtn) firstBtn.addEventListener("click", () => switchTab("add"));
    /* 사진이 없어 실크가 빈 상태 — 같은 화면 아래의 소장품 리스트로 안내 */
    const goList = $("btnGoList");
    if (goList) goList.addEventListener("click", () => {
      if (jbEditing) finishJbEditing();
      const target = $("vaultList");
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("btnPickPhoto").addEventListener("click", () => $("fPhotoInput").click());
    /* `사진 없이 직접 입력하기` — 누르면 아래 폼이 펼쳐지고 브랜드 칸으로 시선을 옮깁니다. */
    const moreBtn = $("btnFormMore");
    if (moreBtn) {
      moreBtn.addEventListener("click", () => {
        setFormMore(true);
        const brand = $("fBrand");
        if (brand) setTimeout(() => brand.focus({ preventScroll: true }), 60);
      });
    }

    $("itemForm").addEventListener("submit", submitItemForm);
    $("btnCancelEdit").addEventListener("click", () => { resetItemForm(); switchTab("vault"); });

    // 정가 확인 (등록 폼)
    $("btnLookupOfficial").addEventListener("click", async () => {
      const brand = $("fBrand").value.trim();
      const name = $("fName").value.trim();
      const spec = $("fSpec").value.trim();
      const statusEl = $("lookupStatus");
      if (!brand) { showToast("브랜드를 먼저 입력해 주세요."); return; }
      statusEl.textContent = `${brand} 정가를 검색하는 중…`;

      const result = await lookupOfficialPrice({
        brand, name, spec,
        source_url: $("fSourceUrl").value.trim() || getBrandInfo(brand).home
      });

      state.formLastChecked = todayStr();
      if (! $("fSourceUrl").value.trim() && getBrandInfo(brand).home) {
        $("fSourceUrl").value = getBrandInfo(brand).home;
      }
      if (result.found) {
        if (result.catalog) {
          applyCatalogToItemForm(result.catalog);
          if (spec) $("fSpec").value = spec;
        } else if (result.estimated) {
          applySearchedPrice(result.price, result.placeNote, result.note, result.basis);
        } else {
          $("fCurrentPrice").value = Number(result.price).toLocaleString("ko-KR");
          state.formSourceType = "공식 홈페이지";
          clearPriceEstimate();
          statusEl.innerHTML = `<strong class="up">정가 확인: ${esc(fmtKRW(result.price))}</strong>`;
        }
      } else {
        state.formSourceType = "직접 입력";
        statusEl.innerHTML = `${esc(result.reason || "자동 확인이 어려워요. 직접 입력해 주세요.")} ${result.url ? `<a class="source-link" href="${esc(result.url)}" target="_blank" rel="noopener">공식 사이트 ↗</a>` : ""}`;
      }
    });

    // 브랜드 자동완성
    bindBrandSuggest("fBrand", "brandSuggestList", "quickBrandChips");
    bindBrandSuggest("wBrand", "wishBrandSuggestList", "quickWishBrandChips");
    renderQuickChips("fBrand", "quickBrandChips");
    renderQuickChips("wBrand", "quickWishBrandChips");

    // 브랜드를 다른 브랜드로 바꾸면, 남아 있던 카탈로그 가격은 지웁니다.
    $("fBrand").addEventListener("input", () => {
      // 검색으로 찾은 추정가도 브랜드가 바뀌면 지웁니다.
      if (state.formEstimatePrice !== null) {
        clearPriceEstimate();
        state.formSourceType = "미확인";
        state.formLastChecked = "";
        $("fCurrentPrice").value = "";
        $("lookupStatus").textContent = "브랜드가 바뀌어 검색 추정가를 지웠어요. '정가 확인'을 다시 눌러 주세요.";
        return;
      }
      if (state.formCatalogPrice === null) return;
      const picked = CATALOG.find((it) => it.brand === $("fBrand").value.trim()
        && Number(it.current_price) === state.formCatalogPrice);
      if (picked) return;
      state.formCatalogPrice = null;
      state.formSourceType = "미확인";
      state.formLastChecked = "";
      $("fCurrentPrice").value = "";
      $("lookupStatus").textContent = "가격을 확인하지 못하면 비워 두세요. 앱은 임의의 가격을 만들지 않습니다.";
      const hint = $("catalogHint");
      if (hint) hint.textContent = CATALOG_HINT;
    });

    // 제품명 카탈로그 자동완성
    const hintEl = $("catalogHint");
    if (hintEl) hintEl.textContent = CATALOG_HINT;
    bindProductSuggest("fName", "fBrand", "productSuggestList", applyCatalogToItemForm);
    bindProductSuggest("wName", "wBrand", "wishProductSuggestList", applyCatalogToWishForm);

    // 카탈로그 가격을 손으로 고치면 출처는 '직접 입력'으로 바뀝니다.
    const priceEl = $("fCurrentPrice");
    if (priceEl) {
      priceEl.addEventListener("input", () => {
        const v = parseNumInput(priceEl.value);
        if (state.formEstimatePrice !== null && v !== state.formEstimatePrice) {
          clearPriceEstimate();
          state.formSourceType = "직접 입력";
          state.formLastChecked = "";
          $("lookupStatus").textContent = "직접 입력한 가격은 '직접 입력'으로 기록됩니다.";
          return;
        }
        if (state.formCatalogPrice === null) return;
        if (v !== state.formCatalogPrice) {
          state.formSourceType = "직접 입력";
          state.formLastChecked = "";
          state.formCatalogPrice = null;
          $("lookupStatus").textContent = "직접 입력한 가격은 '직접 입력'으로 기록됩니다.";
        }
      });
    }

    // 위시리스트
    $("btnOpenWishModal").addEventListener("click", () => {
      renderQuickChips("wBrand", "quickWishBrandChips");
      openModal("wishModal");
    });
    $("btnPickWishPhoto").addEventListener("click", () => $("wPhotoInput").click());
    $("wPhotoInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      state.wishPhotoFile = f;
      $("wPhotoPreview").innerHTML = `<img src="${esc(URL.createObjectURL(f))}" alt="위시"/>`;
    });
    $("wishForm").addEventListener("submit", addWishlist);
    $("purchaseForm").addEventListener("submit", completePurchase);

    // 설정
    $("btnExportJson").addEventListener("click", exportBackup);
    $("btnImportHelp").addEventListener("click", () => {
      askConfirm({
        title: "백업 파일 안내",
        body: `백업은 JSON 파일로 내려받습니다. 사진 파일은 포함되지 않아요.<br/><br/>
          지금은 <strong>내려받기만</strong> 지원하며, 백업 파일을 다시 앱으로 불러오는 기능은 다음 버전에서 제공할 예정입니다.`,
        okLabel: "알겠어요",
        gold: true,
        onOk: async () => {}
      });
    });
    $("btnLogout").addEventListener("click", () => {
      askConfirm({
        title: "로그아웃",
        body: "이 기기에서 로그아웃할까요? 보석함은 클라우드에 그대로 남아 있어요.",
        okLabel: "로그아웃",
        gold: true,
        onOk: async () => { await signOut(); showToast("로그아웃했어요."); }
      });
    });
    $("btnDeleteAccount").addEventListener("click", deleteAccount);

    // 앱으로 돌아왔을 때 — 앱 잠금 확인 후 최신 데이터
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        lockUi.hiddenAt = Date.now();
        return;
      }
      if (document.visibilityState === "visible") {
        lockMaybeOnReturn();
        if (state.user && !state.loading) loadAll().then(renderAll).catch(() => {});
      }
    });
  }

  /* ======================================================== 보석함 구경 (Showcase)
     다른 소장가가 '자랑하기'를 켠 보석함을 익명으로 구경하는 피드입니다.

     · 공개되는 것  : 익명 닉네임 · 보석함 배치 모습 · 브랜드 이름 · 좋아요 수
     · 공개 안 되는 것: 금액 · 구매가 · 상승률 · 이름 · 이메일
       — 올릴 때 제품의 브랜드와 실크 위 자리, 누끼 사진만 담습니다. 가격 필드는
         애초에 payload 에 들어가지 않습니다.
     · 기본은 비공개: 사용자가 '내 보석함 자랑하기'를 켠 경우에만 피드에 올라갑니다.
     · Supabase jewelry_showcases / showcase_likes 테이블이 아직 없어도 화면이
       비지 않도록, 워티크 톤의 예시 쇼케이스(예시 배지)로 채웁니다. */
  const SC_TABLE = "jewelry_showcases";
  const SC_LIKE_TABLE = "showcase_likes";
  const SC_BUCKET = "showcase-photos";          /* 공개 버킷 — 자랑하기를 켠 사진만 */
  const SC_LIKED_KEY = "worthique_showcase_liked_v1";
  const SC_CACHE_KEY = "worthique_showcase_cache_v1";
  const SC_NICK_KEY = "worthique_showcase_nick_v1";
  const SC_MAX_PIECES = 12;                     /* 피드 카드에 올리는 최대 제품 수 */
  const SC_NICK_MIN = 2;                        /* 익명 닉네임 — 직접 바꿀 때의 글자 수 */
  const SC_NICK_MAX = 18;

  const SC_NICK_WORDS = ["샴페인 골드", "블랙 오닉스", "로즈 쿼츠", "펄 화이트", "미드나잇 사파이어",
    "아이보리 실크", "바닐라 캐시미어", "앰버 브라운", "스노우 마블", "세이지 그레이"];

  /* 예시 보석함의 금빛 라인 아트 — 사진이 아닌 그림이라 개인정보가 섞이지 않습니다. */
  /* 그림(100x100)이 상자 안에서 작아 보이지 않도록, 그림마다 알맞게 확대합니다. */
  const SC_ART_SCALE = { ring: 1.5, necklace: 1.18, earring: 1.6, watch: 1.12, bracelet: 1.85, bag: 1.42, pendant: 1.3 };

  const SC_ART = {
    /* 솔리테어 링 — 밴드 위에 다이아몬드 */
    ring: '<circle cx="50" cy="66" r="16"/>'
      + '<path class="gem" d="M50 27.5 58.5 37 50 46.5 41.5 37Z"/>'
      + '<path d="M41.5 37h17M50 27.5V46.5M44 46 41 54M56 46 59 54"/>',
    /* 네크리스 — 가는 체인과 페어 드롭 펜던트 */
    necklace: '<path d="M23 12c1.5 23 13 41 27 41s25.5-18 27-41"/>'
      + '<circle cx="30" cy="22" r="1.8"/><circle cx="36" cy="35" r="1.8"/>'
      + '<circle cx="64" cy="35" r="1.8"/><circle cx="70" cy="22" r="1.8"/>'
      + '<path d="M50 53v6"/>'
      + '<path class="gem" d="M50 59c5.6 0 9.8 5 9.8 11S55.6 82 50 82s-9.8-6-9.8-12S44.4 59 50 59Z"/>'
      + '<path d="M50 59v23"/>',
    /* 이어링 — 두 짝 후프와 드롭 */
    earring: '<circle cx="34" cy="30" r="9.5"/><path d="M34 39.5v5"/>'
      + '<path class="gem" d="M34 44.5c3.8 0 6.6 3.2 6.6 7.2S37.8 59 34 59s-6.6-3.3-6.6-7.3 2.8-7.2 6.6-7.2Z"/>'
      + '<circle cx="66" cy="30" r="9.5"/><path d="M66 39.5v5"/>'
      + '<path class="gem" d="M66 44.5c3.8 0 6.6 3.2 6.6 7.2S69.8 59 66 59s-6.6-3.3-6.6-7.3 2.8-7.2 6.6-7.2Z"/>',
    /* 워치 — 케이스·다이얼·크라운 */
    watch: '<path d="M42.5 31V15.5c0-1.4 1.1-2.5 2.5-2.5h10c1.4 0 2.5 1.1 2.5 2.5V31"/>'
      + '<path d="M42.5 69v15.5c0 1.4 1.1 2.5 2.5 2.5h10c1.4 0 2.5-1.1 2.5-2.5V69"/>'
      + '<rect x="36" y="31" width="28" height="38" rx="10"/>'
      + '<path d="M64 42.5h4.2v7H64"/>'
      + '<circle cx="50" cy="50" r="10.2"/>'
      + '<path d="M50 41.6v2.6M50 55.8v2.6M41.6 50h2.6M55.8 50h2.6"/>'
      + '<path d="M50 50v-6.2M50 50l4.6 2.6"/>',
    /* 브레이슬릿 — 링크가 이어지는 테니스 브레이슬릿 */
    bracelet: '<ellipse cx="50" cy="55" rx="23" ry="12.6"/>'
      + '<circle cx="29.5" cy="48.5" r="3"/><circle cx="36.5" cy="41.8" r="3"/>'
      + '<circle cx="45" cy="38.5" r="3"/><circle cx="55" cy="38.5" r="3"/>'
      + '<circle cx="63.5" cy="41.8" r="3"/><circle cx="70.5" cy="48.5" r="3"/>'
      + '<circle cx="50" cy="66.6" r="2.6"/><path d="M50 63.2v-2.4"/>',
    /* 백 — 플랩과 클라스프 */
    bag: '<path d="M27 41h46l-4.4 41H31.4Z"/>'
      + '<path d="M27 41h46l-2 11H29Z"/>'
      + '<path d="M38.5 41c0-12.4 5-19 11.5-19s11.5 6.6 11.5 19"/>'
      + '<rect x="46" y="46.6" width="8" height="6" rx="1.6"/>'
      + '<path d="M35.5 72h29" stroke-dasharray="2 3.4"/>',
    /* 펜던트 — 네 잎 클로버 */
    pendant: '<path d="M50 38V17"/><path d="M45.5 17h9"/>'
      + '<circle cx="50" cy="45.4" r="5.4"/><circle cx="50" cy="56" r="5.4"/>'
      + '<circle cx="44.7" cy="50.7" r="5.4"/><circle cx="55.3" cy="50.7" r="5.4"/>'
      + '<circle cx="50" cy="50.7" r="2.2"/>'
  };

  /* 예시 쇼케이스 — 실제 데이터가 하나도 없을 때만 보입니다(예시 배지). */
  const SC_EXAMPLES = [
    {
      id: "ex-champagne", example: true, theme: "ivory", nickname: "샴페인 골드 #012",
      brands: ["샤넬", "까르띠에", "티파니"], item_count: 4,
      items: [
        { brand: "샤넬", art: "bag", x: 32, y: 34, w: 38, r: -5, z: 3 },
        { brand: "까르띠에", art: "necklace", x: 70, y: 32, w: 34, r: 8, z: 2 },
        { brand: "티파니", art: "ring", x: 28, y: 74, w: 22, r: 9, z: 5 },
        { brand: "까르띠에", art: "bracelet", x: 68, y: 72, w: 30, r: -8, z: 4 }
      ]
    },
    {
      id: "ex-midnight", example: true, theme: "dark", nickname: "미드나잇 사파이어 #027",
      brands: ["롤렉스", "불가리", "반클리프 아펠"], item_count: 3,
      items: [
        { brand: "롤렉스", art: "watch", x: 32, y: 38, w: 31, r: -7, z: 3 },
        { brand: "반클리프 아펠", art: "pendant", x: 71, y: 34, w: 26, r: 8, z: 4 },
        { brand: "불가리", art: "ring", x: 56, y: 74, w: 21, r: -6, z: 5 }
      ]
    },
    {
      id: "ex-ivory", example: true, theme: "ivory", nickname: "아이보리 실크 #058",
      brands: ["에르메스", "루이 비통", "티파니"], item_count: 3,
      items: [
        { brand: "에르메스", art: "bag", x: 47, y: 42, w: 42, r: -3, z: 3 },
        { brand: "티파니", art: "earring", x: 25, y: 29, w: 22, r: -9, z: 4 },
        { brand: "루이 비통", art: "ring", x: 76, y: 70, w: 21, r: 8, z: 5 }
      ]
    },
    {
      id: "ex-rose", example: true, theme: "dark", nickname: "로즈 쿼츠 #031",
      brands: ["까르띠에", "쇼메", "피아제"], item_count: 3,
      items: [
        { brand: "까르띠에", art: "necklace", x: 50, y: 28, w: 36, r: 0, z: 3 },
        { brand: "쇼메", art: "pendant", x: 26, y: 71, w: 25, r: -7, z: 5 },
        { brand: "피아제", art: "watch", x: 73, y: 68, w: 28, r: 7, z: 4 }
      ]
    }
  ];

  function scReadLiked() {
    try {
      const raw = localStorage.getItem(SC_LIKED_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set((Array.isArray(arr) ? arr : []).map(String));
    } catch (e) { return new Set(); }
  }

  const sc = {
    pane: "mine",
    loaded: false,
    loading: false,
    busy: false,
    rows: [],
    mine: null,
    nick: "",
    pending: new Set(),
    liked: scReadLiked()
  };

  function scNum(v, d) {
    const n = Number(v);
    return isFinite(n) ? n : d;
  }

  function scRound(v, digits) {
    const p = Math.pow(10, digits || 0);
    return Math.round(scNum(v, 0) * p) / p;
  }

  function scHash(str) {
    let h = 2166136261;
    const s = String(str || "");
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
  }

  /* 익명 닉네임 — 계정마다 한 번 정해지면 늘 같은 이름으로 남습니다.
     사용자가 직접 바꾼 이름은 계정 메타데이터(showcase_nickname)에 남겨 두므로
     다른 기기에서도 같은 이름으로 보입니다. 메타데이터 → 이 기기(localStorage)
     → 계정 번호로 만든 이름 순서로 읽습니다. */
  function scNickname() {
    if (sc.nick) return sc.nick;
    const meta = (state.user && state.user.user_metadata) || {};
    let nick = scNickClean(meta.showcase_nickname);
    if (!nick) {
      try { nick = scNickClean(localStorage.getItem(SC_NICK_KEY)); } catch (e) { nick = ""; }
    }
    if (!nick) {
      /* 로그인 전에는 이름을 만들지 않습니다 — 계정 번호가 있어야 늘 같은 이름이 됩니다. */
      if (!state.user) return "익명의 소장가";
      const h = scHash(state.user.id);
      nick = `${SC_NICK_WORDS[h % SC_NICK_WORDS.length]} #${100 + (h % 900)}`;
    }
    sc.nick = nick;
    try { localStorage.setItem(SC_NICK_KEY, nick); } catch (e) { /* 저장 못 해도 이번엔 보임 */ }
    return nick;
  }

  /* 닉네임 입력값 정리 — 앞뒤 공백과 눈에 보이지 않는 문자를 지우고,
     사이의 여러 공백은 한 칸으로 줄입니다. */
  function scNickClean(raw) {
    return String(raw == null ? "" : raw)
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /* 글자 수 — 이모지도 한 글자로 셉니다. */
  function scNickLen(s) {
    return Array.from(String(s || "")).length;
  }

  function scNickError(msg) {
    const el = $("scNickErr");
    const form = $("scNickForm");
    if (el) { el.textContent = msg || ""; el.hidden = !msg; }
    if (form) form.classList.toggle("has-error", !!msg);
  }

  /* 닉네임을 화면에 다시 칠합니다 — 내 카드의 이름과, 피드에 올라간 내 카드. */
  function scPaintNick() {
    const nick = scNickname();
    const el = $("scMineNick");
    if (el) el.textContent = nick;
    const id = sc.mine && sc.mine.id ? String(sc.mine.id) : "";
    if (id) {
      document.querySelectorAll(`.sc-card[data-sc-open="${scCssEsc(id)}"] .sc-card-nick`)
        .forEach((n) => { n.textContent = nick; });
    }
  }

  /* 따옴표가 든 값도 안전하게 선택자에 넣습니다. */
  function scCssEsc(v) {
    return String(v).replace(/["\\]/g, "\\$&");
  }

  function scNickOpenEdit() {
    const foot = $("scMineFoot");
    const form = $("scNickForm");
    const inp = $("scNickInput");
    if (!foot || !form || !inp) return;
    foot.classList.add("is-editing");
    form.hidden = false;
    inp.value = scNickname();
    scNickError("");
    const save = $("scNickSave");
    if (save) { save.disabled = false; save.textContent = "저장"; }
    try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); }
    try { inp.setSelectionRange(0, inp.value.length); } catch (e) { /* 선택하지 못해도 괜찮습니다 */ }
  }

  function scNickCloseEdit() {
    const foot = $("scMineFoot");
    const form = $("scNickForm");
    if (foot) foot.classList.remove("is-editing");
    if (form) form.hidden = true;
    scNickError("");
  }

  /* 닉네임 저장 — ① 이 기기 ② 계정 메타데이터 ③ 공개 중인 보석함 행 순서로 남깁니다.
     공개 피드의 카드는 새 이름으로 바로 바뀌고, 순서가 흔들리지 않도록
     updated_at 은 건드리지 않습니다(닉네임을 바꿨다고 피드 맨 위로 올라가지 않게). */
  async function scNickCommit() {
    const inp = $("scNickInput");
    if (!inp) return;
    const next = scNickClean(inp.value);
    const len = scNickLen(next);
    if (!next) { scNickError("닉네임을 입력해 주세요."); inp.focus(); return; }
    if (len < SC_NICK_MIN) { scNickError("두 글자 이상 입력해 주세요."); inp.focus(); return; }
    if (len > SC_NICK_MAX) { scNickError("열여덟 자까지 쓸 수 있어요."); inp.focus(); return; }
    if (next === scNickname()) { scNickCloseEdit(); return; }
    if (sc.busy) return;
    sc.busy = true;
    const saveBtn = $("scNickSave");
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "저장 중"; }

    /* ① 이 기기 — 서버가 잠시 안 되더라도 지금 화면에는 바로 반영 */
    sc.nick = next;
    try { localStorage.setItem(SC_NICK_KEY, next); } catch (e) { /* 저장 못 해도 이번엔 보임 */ }
    if (sc.mine) sc.mine.nickname = next;
    if (state.user) {
      sc.rows.forEach((r) => { if (r.user_id === state.user.id) r.nickname = next; });
    }
    scPaintNick();

    let savedToAccount = false;
    let feedOk = true;
    try {
      /* ② 계정 — 다른 기기에서도 같은 이름으로 */
      if (sb && state.user) {
        const res = await sb.auth.updateUser({ data: { showcase_nickname: next } });
        if (res && res.error) console.warn("showcase nickname metadata failed", res.error);
        else savedToAccount = true;
      }
      /* ③ 공개 중인 보석함 — 피드 카드에 새 이름이 바로 보이도록 */
      if (sb && state.user && sc.mine && sc.mine.is_public) {
        const res = await sb.from(SC_TABLE).update({ nickname: next }).eq("user_id", state.user.id);
        if (res && res.error) { console.warn("showcase nickname update failed", res.error); feedOk = false; }
        else if (res && res.data) {
          sc.rows.forEach((r) => { if (state.user && r.user_id === state.user.id) r.nickname = next; });
        }
      }
    } catch (e) {
      console.warn("showcase nickname save failed", e);
      feedOk = false;
    } finally {
      sc.busy = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "저장"; }
    }

    scCacheSave();
    scPaintNick();
    scNickCloseEdit();
    if (!feedOk) showToast("이 기기에는 새 닉네임을 담았어요. 피드는 다시 올릴 때 바뀝니다.");
    else if (!savedToAccount && state.user) showToast("새 닉네임을 담았어요. 다른 기기에는 연결되면 반영됩니다.");
    else showToast("익명 닉네임을 바꿨어요.");
  }

  function scMissing(err) {
    const code = String((err && err.code) || "");
    const msg = String((err && (err.message || err.error_description)) || err || "");
    return code === "42P01" || code === "404" || /does not exist|not found|relation .* does not/i.test(msg);
  }

  /* 보석함 카드의 세로 비율 — 올릴 때의 실크 화보 비율(box_ar)을 그대로 따릅니다.
     (모르는 값이면 기본 1.16 — 한 사람 보석함이 세로로 길어도 카드가 과하게 커지지 않게 한도를 둡니다.) */
  function scBoxAr(row) {
    return Math.min(1.62, Math.max(0.95, scNum(row && row.box_ar, 1.16))).toFixed(3);
  }

  function scBrandLine(row) {
    const list = (row.brands || []).filter(Boolean);
    if (!list.length) {
      const seen = [];
      (row.items || []).forEach((p) => { if (p.brand && seen.indexOf(p.brand) < 0) seen.push(p.brand); });
      list.push.apply(list, seen);
    }
    const head = list.slice(0, 3).join(" · ");
    return list.length > 3 ? `${head} 외 ${list.length - 3}` : head;
  }

  /* 실크 미니 보석함 — 제품마다 실크 위 자리(--x·--y)와 폭(--w)만 그대로 옮깁니다.
     사진이 없으면 브랜드 이니셜 메달, 예시는 금빛 라인 아트로 그립니다. */
  function scPiecesHtml(items) {
    const list = Array.isArray(items) ? items.slice(0, 16) : [];
    return list.map((p) => {
      const x = scNum(p.x, 50), y = scNum(p.y, 50), w = scNum(p.w, 20);
      const r = scNum(p.r, 0), z = scNum(p.z, 1);
      const style = `--x:${x.toFixed(2)}%;--y:${y.toFixed(2)}%;--w:${w.toFixed(2)}%;--rot:${r.toFixed(1)}deg;--z:${Math.round(z)};`;
      if (p.art) {
        const k = SC_ART_SCALE[p.art] || 1;
        const art = `<g transform="translate(50 50) scale(${k}) translate(-50 -50)">${SC_ART[p.art] || SC_ART.ring}</g>`;
        return `<span class="jb-piece sc-art-piece" style="${style}" aria-hidden="true"><svg class="sc-art" viewBox="0 0 100 100" aria-hidden="true">${art}</svg></span>`;
      }
      if (p.photo) {
        /* 사진을 못 불러오면(공개 버킷이 아직 없거나 지워졌으면) 브랜드 이니셜 메달로 조용히 대체 */
        return `<span class="jb-piece is-photo is-cut" style="${style}"><span class="jb-medal sc-fb" aria-hidden="true"><span class="jb-medal-mono">${esc(brandMonogram(p.brand))}</span></span><img src="${esc(p.photo)}" alt="" loading="lazy" decoding="async" onerror="this.parentNode.classList.add('is-fb')" /></span>`;
      }
      return `<span class="jb-piece is-medal" style="${style}" aria-hidden="true"><span class="jb-medal"><span class="jb-medal-mono">${esc(brandMonogram(p.brand))}</span></span></span>`;
    }).join("");
  }

  function scHeartSvg() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.1c-1.4-.9-7.7-4.7-7.7-9.4a4.15 4.15 0 0 1 7.7-2.2 4.15 4.15 0 0 1 7.7 2.2c0 4.7-6.3 8.5-7.7 9.4z"/></svg>';
  }

  function scCardHtml(row) {
    const mine = !row.example && row.user_id && state.user && row.user_id === state.user.id;
    const liked = sc.liked.has(String(row.id));
    const count = row.example ? "" : String(scNum(row.like_count, 0));
    const likeBtn = row.example
      ? `<span class="sc-like is-static" aria-hidden="true">${scHeartSvg()}</span>`
      : `<button type="button" class="sc-like" data-sc-like="${esc(row.id)}" aria-pressed="${liked ? "true" : "false"}" aria-label="좋아요">
           ${scHeartSvg()}<span class="sc-like-n num">${count}</span>
         </button>`;
    const badge = row.example
      ? '<span class="sc-badge">예시</span>'
      : (mine ? '<span class="sc-badge is-mine">내 보석함</span>' : "");
    return `<div class="sc-card" data-sc-open="${esc(row.id)}" role="button" tabindex="0" aria-label="${esc(row.nickname || "익명")}의 보석함">
      <div class="sc-frame" data-theme="${row.theme === "dark" ? "dark" : "ivory"}" style="aspect-ratio:1 / ${scBoxAr(row)}">
        <div class="sc-silk" aria-hidden="true"></div>
        <div class="sc-scene">${scPiecesHtml(row.items)}</div>
        ${badge}
      </div>
      <div class="sc-meta">
        <span class="sc-card-nick">${esc(row.nickname || "익명의 소장가")}</span>
        ${likeBtn}
      </div>
      <div class="sc-brands">${esc(scBrandLine(row))}</div>
    </div>`;
  }

  function scEmptyHtml() {
    return `<div class="sc-empty">
      <div class="sc-empty-title">아직 구경할 보석함이 없어요</div>
      <div class="sc-empty-desc">내 보석함을 자랑하면 이 자리에 첫 번째로 올라갑니다.</div>
    </div>`;
  }

  function scRowById(id) {
    const key = String(id);
    return sc.rows.filter((r) => String(r.id) === key)[0] || SC_EXAMPLES.filter((r) => String(r.id) === key)[0] || null;
  }

  function scSyncMine() {
    const on = !!(sc.mine && sc.mine.is_public);
    const sw = $("scToggle");
    if (sw) {
      sw.setAttribute("aria-checked", on ? "true" : "false");
      sw.disabled = sc.busy;
    }
    const foot = $("scMineFoot");
    if (foot) foot.hidden = !on;
    if (!on) scNickCloseEdit();      /* 내리면 입력칸도 함께 집어 둡니다 */
    const nick = $("scMineNick");
    if (nick) nick.textContent = scNickname();
  }

  function renderShowcase() {
    const grid = $("showcaseFeed");
    if (!grid) return;
    scSyncMine();
    const note = $("scNote");
    if (!sc.loaded) {
      if (note) note.hidden = true;
      grid.innerHTML = '<div class="sc-loading">보석함을 불러오는 중…</div>';
      return;
    }
    const useExamples = sc.rows.length === 0;
    if (note) {
      note.hidden = !useExamples;
      note.textContent = useExamples ? "아직 공개된 보석함이 없어, 워티크 톤의 예시로 채워 두었어요." : "";
    }
    const list = useExamples ? SC_EXAMPLES : sc.rows;
    grid.innerHTML = list.length ? list.map(scCardHtml).join("") : scEmptyHtml();
  }

  function scCacheSave() {
    try {
      localStorage.setItem(SC_CACHE_KEY, JSON.stringify({
        at: Date.now(),
        mine: sc.mine,
        rows: sc.rows.map((r) => ({
          id: r.id, user_id: r.user_id, nickname: r.nickname, theme: r.theme,
          items: r.items, brands: r.brands, item_count: r.item_count, box_ar: r.box_ar,
          like_count: scNum(r.like_count, 0), updated_at: r.updated_at
        }))
      }));
    } catch (e) { /* 저장 공간이 없어도 괜찮습니다 */ }
  }

  function scCacheLoad() {
    try {
      const raw = localStorage.getItem(SC_CACHE_KEY);
      const o = raw ? JSON.parse(raw) : null;
      if (!o) return false;
      if (o.mine) sc.mine = o.mine;
      if (Array.isArray(o.rows) && o.rows.length) { sc.rows = o.rows; return true; }
    } catch (e) { /* 무시 */ }
    return false;
  }

  /* 피드 불러오기 — 실패하면 마지막으로 본 사본 → 예시 순서로 대체합니다. */
  async function scLoad(force) {
    if (!sb || !state.user) { sc.loaded = true; renderShowcase(); return; }
    if (sc.loading) return;
    if (sc.loaded && !force) return;
    sc.loading = true;
    if (!sc.loaded) renderShowcase();
    try {
      const mineRes = await sb.from(SC_TABLE)
        .select("*")
        .eq("user_id", state.user.id)
        .maybeSingle();
      if (mineRes && !mineRes.error) sc.mine = mineRes.data || null;

      const feedRes = await sb.from(SC_TABLE)
        .select("*")
        .eq("is_public", true)
        .order("updated_at", { ascending: false })
        .limit(30);
      if (feedRes && feedRes.error) throw feedRes.error;

      const rows = (feedRes && feedRes.data) || [];
      const counts = {};
      if (rows.length) {
        const ids = rows.map((r) => r.id);
        const likeRes = await sb.from(SC_LIKE_TABLE).select("showcase_id,user_id").in("showcase_id", ids).limit(2000);
        if (likeRes && !likeRes.error) {
          (likeRes.data || []).forEach((l) => {
            counts[l.showcase_id] = (counts[l.showcase_id] || 0) + 1;
            if (state.user && l.user_id === state.user.id) sc.liked.add(String(l.showcase_id));
          });
        }
      }
      sc.rows = rows.map((r) => Object.assign({}, r, { like_count: counts[r.id] || 0, example: false }));
      scCacheSave();
      /* 내 보석함이 피드에 있으면 스위치도 켜진 상태로 */
      if (!sc.mine) {
        const own = sc.rows.filter((r) => r.user_id === state.user.id)[0];
        if (own) sc.mine = Object.assign({}, own, { is_public: true });
      }
    } catch (e) {
      console.warn("showcase load failed", e);
      scCacheLoad();
    } finally {
      sc.loading = false;
      sc.loaded = true;
      renderShowcase();
    }
  }

  /* 공개 사진 주소 → 버킷 안 경로 (주소에 붙은 ?v=… 캐시 쿼리는 떼고 읽습니다). */
  function scPhotoPath(url) {
    const u = String(url || "").split("?")[0];
    const tag = `/object/public/${SC_BUCKET}/`;
    const k = u.indexOf(tag);
    return k >= 0 ? decodeURIComponent(u.slice(k + tag.length)) : "";
  }

  /* 실크 위 제품 사진을 공개 버킷으로 한 장씩 복사합니다.
     (내 사진은 비공개 버킷에 있어 남이 읽을 수 없으므로, 자랑하기를 켠 것만 공개본을 만듭니다.)
     실패해도 자랑하기 자체는 진행 — 그 제품은 브랜드 이니셜 메달로 보입니다. */
  async function scUploadPiece(it, cut) {
    if (!sb || !state.user) return "";
    const src = (cut && cut.src) || photoUrl(it.photo_path);
    if (!src) return "";
    try {
      const res = await fetch(src);
      if (!res || !res.ok) return "";
      const blob = await res.blob();
      if (!blob || !blob.size) return "";
      const type = blob.type && blob.type.indexOf("image/") === 0 ? blob.type : "image/png";
      const ext = type === "image/jpeg" ? "jpg" : type === "image/webp" ? "webp" : "png";
      const path = `${state.user.id}/showcase/${it.id}.${ext}`;
      /* 사진을 바꿔 올리면 같은 경로를 덮어쓰므로, CDN·브라우저 캐시를 남기지 않도록
         cacheControl 0으로 올리고 주소 끝에 ?v=<시각>을 붙여 새 사본을 가리키게 합니다. */
      const up = await sb.storage.from(SC_BUCKET).upload(path, blob, { upsert: true, contentType: type, cacheControl: "0" });
      if (up && up.error) {
        console.warn("showcase photo upload failed", up.error);
        return "";
      }
      const pub = sb.storage.from(SC_BUCKET).getPublicUrl(path);
      const base = (pub && pub.data && pub.data.publicUrl) || "";
      return base ? `${base}?v=${Date.now()}` : "";
    } catch (e) {
      console.warn("showcase photo failed", e);
      return "";
    }
  }

  /* 내 보석함 올리기 — 지금 실크 위 배치 그대로, 익명 닉네임으로.
     opts.silent = true 이면(자동 갱신) 토스트 없이 조용히 반영만 합니다. */
  async function scPublish(opts) {
    const silent = !!(opts && opts.silent);
    const toast = (msg) => { if (!silent) showToast(msg); };
    if (!sb || !state.user) { toast("로그인하면 내 보석함을 자랑할 수 있어요."); return false; }
    if (sc.busy) return false;
    /* 실크 화보와 같은 기준 — 사진이 있고 편집 × 로 뺀 제품은 공개하지 않습니다. */
    const list = jbBoxListFor(state.items);
    if (!list.length) {
      toast("사진이 있는 소장품을 먼저 보석함에 담아 주세요.");
      return false;
    }
    const prevItems = (sc.mine && Array.isArray(sc.mine.items)) ? sc.mine.items : [];
    sc.busy = true;
    scSyncMine();
    try {
      const built = sceneLayout(list);
      const pieces = built.pieces.map(withPlacement).slice(0, SC_MAX_PIECES);
      /* 화보 비율 — 카드 쪽(scBoxAr)과 같은 한도(0.95~1.62)로 맞춥니다.
         한도에 걸려 카드가 더 납작해지면, 자리(y%)도 그 비율만큼 다시 맞춰야
         보석함에서와 같은 높이에 옵니다. */
      const arRaw = (built.height || 116) / 100;
      const boxAr = Math.min(1.62, Math.max(0.95, arRaw));
      const yK = arRaw / boxAr;
      /* 금액·구매가·상승률·이름은 담지 않습니다 — 브랜드와 자리, 사진뿐. */
      const out = pieces.map((p) => ({
        brand: p.it.brand || "",
        photo: "",
        x: scRound(p.x, 2),
        y: scRound(p.y * yK, 2),
        /* 편집에서 두 손가락으로 바꾼 크기(p.scale)를 폭에 접어 넣습니다 —
           쇼케이스는 배율 없이 폭(--w)만 그리므로, 곱하지 않으면 늘 1.0배로 보입니다. */
        w: scRound(p.w * (scNum(p.scale, 1) || 1), 2),
        r: scRound(p.rot, 1),
        z: Math.round(scNum(p.z, 1))
      }));
      for (let i = 0; i < pieces.length; i += 3) {
        const chunk = pieces.slice(i, i + 3);
        const urls = await Promise.all(chunk.map((p) => scUploadPiece(p.it, cutInfoFor(p.it))));
        chunk.forEach((p, j) => { out[i + j].photo = urls[j] || ""; });
      }
      const brands = [];
      pieces.forEach((p) => {
        const b = String(p.it.brand || "").trim();
        if (b && brands.indexOf(b) < 0) brands.push(b);
      });
      const row = {
        user_id: state.user.id,
        nickname: scNickname(),
        theme: getTheme() === "dark" ? "dark" : "ivory",
        box_ar: scRound(boxAr, 3),
        items: out,
        brands: brands.slice(0, 8),
        item_count: out.length,
        is_public: true,
        updated_at: new Date().toISOString()
      };
      const res = await sb.from(SC_TABLE).upsert(row, { onConflict: "user_id" }).select("*").maybeSingle();
      if (res && res.error) {
        console.warn("showcase publish failed", res.error);
        toast(scMissing(res.error)
          ? "자랑하기는 Supabase 준비(SQL 실행) 후에 켜져요."
          : "지금은 올리지 못했어요. 잠시 뒤 다시 시도해 주세요.");
        return false;
      }
      /* 공개 버킷에 남은 옛 사본 정리 — 사진 교체(확장자 변경)·숨김·삭제로 더 이상 쓰지 않는 파일 */
      try {
        const keep = {};
        out.forEach((p) => { const path = scPhotoPath(p.photo); if (path) keep[path] = 1; });
        const stale = [];
        prevItems.forEach((p) => {
          const path = scPhotoPath(p && p.photo);
          if (path && !keep[path] && stale.indexOf(path) < 0) stale.push(path);
        });
        if (stale.length) await sb.storage.from(SC_BUCKET).remove(stale);
      } catch (cleanErr) { console.warn("showcase stale photo cleanup failed", cleanErr); }
      sc.mine = Object.assign({}, row, (res && res.data) || {});
      sc.loaded = true;
      const prevRow = scRowById(sc.mine.id);
      const prevCount = prevRow ? scNum(prevRow.like_count, 0) : (sc.liked.has(String(sc.mine.id)) ? 1 : 0);
      sc.rows = [Object.assign({ like_count: prevCount, example: false }, sc.mine)]
        .concat(sc.rows.filter((r) => String(r.id) !== String(sc.mine.id) && r.user_id !== state.user.id));
      scCacheSave();
      toast("내 보석함을 익명으로 올렸어요. 금액은 보이지 않아요.");
      renderShowcase();
      return true;
    } catch (e) {
      console.warn("showcase publish failed", e);
      toast("지금은 올리지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      return false;
    } finally {
      sc.busy = false;
      scSyncMine();
    }
  }

  /* 내 보석함 내리기 — 피드에서 조용히 사라집니다(좋아요 기록은 남겨 둡니다). */
  async function scUnpublish() {
    if (!sb || !state.user) return false;
    if (sc.busy) return false;
    sc.busy = true;
    scSyncMine();
    try {
      const res = await sb.from(SC_TABLE).update({ is_public: false, updated_at: new Date().toISOString() }).eq("user_id", state.user.id);
      if (res && res.error) {
        console.warn("showcase unpublish failed", res.error);
        showToast(scMissing(res.error)
          ? "자랑하기는 Supabase 준비(SQL 실행) 후에 켜져요."
          : "지금은 내리지 못했어요. 잠시 뒤 다시 시도해 주세요.");
        return false;
      }
      /* 내리면 공개 사진도 함께 지웁니다 — 주소를 아는 사람이 다시 볼 수 없도록. */
      try {
        const paths = (((sc.mine && sc.mine.items) || []))
          .map((it) => scPhotoPath(it && it.photo))
          .filter(Boolean);
        if (paths.length) await sb.storage.from(SC_BUCKET).remove(paths);
      } catch (e) { /* 사진을 못 지워도 피드에서는 내려갑니다 */ }
      sc.mine = Object.assign({}, sc.mine || {}, { is_public: false });
      sc.rows = sc.rows.filter((r) => !(state.user && r.user_id === state.user.id));
      scCacheSave();
      showToast("내 보석함을 피드에서 내렸어요.");
      renderShowcase();
      return true;
    } catch (e) {
      console.warn("showcase unpublish failed", e);
      showToast("지금은 내리지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      return false;
    } finally {
      sc.busy = false;
      scSyncMine();
    }
  }

  /* ---------------------------------------------- Showcase 자동 갱신
     '내 보석함 자랑하기'가 이미 켜져 있는 계정에 한해, 사진 교체·새 AI 누끼·
     보석함 배치/숨김 저장 뒤에 공개 사본(scPublish)을 백그라운드로 다시 맞춥니다.
     · 서버의 is_public 이 true 일 때만 올립니다(다른 기기에서 내렸으면 건드리지 않음).
     · 실패해도 조용히 로그만 남기고 앱 동작에는 영향이 없습니다.
     · 여러 번 불려도 잠시 모았다가 마지막 한 번만 보냅니다(디바운스). */
  let scAutoTimer = 0;
  let scAutoRunning = false;
  let scAutoAgain = false;

  function scheduleShowcaseSync(delay) {
    const wait = isFinite(delay) ? Math.max(0, Number(delay)) : 1200;
    if (scAutoTimer) window.clearTimeout(scAutoTimer);
    scAutoTimer = window.setTimeout(() => {
      scAutoTimer = 0;
      runShowcaseSync();
    }, wait);
  }

  async function runShowcaseSync() {
    if (scAutoRunning) { scAutoAgain = true; return; }
    if (!sb || !state.user) return;
    scAutoRunning = true;
    try {
      /* 이 계정의 보석함이 지금 공개 상태인지 서버에서 먼저 확인합니다. */
      const res = await sb.from(SC_TABLE).select("*").eq("user_id", state.user.id).maybeSingle();
      if (res && res.error) { console.warn("showcase auto-sync check failed", res.error); return; }
      const row = res && res.data;
      if (!row) return;
      sc.mine = row;
      if (!row.is_public) return;
      if (sc.busy) { scAutoAgain = true; return; }   /* 사용자가 토글을 조작 중이면 잠시 뒤에 */
      const ok = await scPublish({ silent: true });
      if (!ok) console.warn("showcase auto-sync skipped or failed");
    } catch (e) {
      console.warn("showcase auto-sync failed", e);
    } finally {
      scAutoRunning = false;
      if (scAutoAgain) {
        scAutoAgain = false;
        scheduleShowcaseSync(1500);
      }
    }
  }

  function scPaintLike(id) {
    const row = scRowById(id);
    if (!row) return;
    const liked = sc.liked.has(String(row.id));
    document.querySelectorAll(`[data-sc-like="${String(row.id)}"]`).forEach((btn) => {
      btn.setAttribute("aria-pressed", liked ? "true" : "false");
      const n = btn.querySelector(".sc-like-n");
      if (n) n.textContent = String(scNum(row.like_count, 0));
    });
  }

  /* 좋아요 — 화면에 먼저 반영하고, 서버가 거절하면 되돌립니다. */
  async function scToggleLike(id) {
    const row = scRowById(id);
    if (!row || row.example) { showToast("예시 보석함이에요. 좋아요는 실제 보석함에 남길 수 있어요."); return; }
    if (!sb || !state.user) { showToast("로그인하면 좋아요를 남길 수 있어요."); return; }
    if (sc.pending.has(String(id))) return;
    sc.pending.add(String(id));
    const key = String(id);
    const on = !sc.liked.has(key);
    const before = scNum(row.like_count, 0);
    if (on) sc.liked.add(key); else sc.liked.delete(key);
    row.like_count = Math.max(0, before + (on ? 1 : -1));
    scPaintLike(key);
    try {
      let res;
      if (on) {
        res = await sb.from(SC_LIKE_TABLE).upsert(
          { showcase_id: id, user_id: state.user.id },
          { onConflict: "showcase_id,user_id", ignoreDuplicates: true }
        );
      } else {
        res = await sb.from(SC_LIKE_TABLE).delete().eq("showcase_id", id).eq("user_id", state.user.id);
      }
      if (res && res.error) throw res.error;
      try { localStorage.setItem(SC_LIKED_KEY, JSON.stringify(Array.from(sc.liked))); } catch (e) { /* 무시 */ }
      scCacheSave();
    } catch (e) {
      console.warn("showcase like failed", e);
      if (on) sc.liked.delete(key); else sc.liked.add(key);
      row.like_count = before;
      scPaintLike(key);
      showToast(scMissing(e) ? "좋아요는 Supabase 준비(SQL 실행) 후에 저장돼요." : "좋아요를 저장하지 못했어요.");
    } finally {
      sc.pending.delete(key);
    }
  }

  function scLikeButtonHtml(row) {
    if (row.example) return `<span class="sc-like is-static" aria-hidden="true">${scHeartSvg()}</span>`;
    const liked = sc.liked.has(String(row.id));
    return `<button type="button" class="sc-like" data-sc-like="${esc(row.id)}" aria-pressed="${liked ? "true" : "false"}" aria-label="좋아요">
      ${scHeartSvg()}<span class="sc-like-n num">${scNum(row.like_count, 0)}</span>
    </button>`;
  }

  /* 카드를 누르면 조금 더 크게 — 금액·실명 없이 익명으로 공유된 보석함임을 함께 알립니다. */
  function scOpen(id) {
    const row = scRowById(id);
    if (!row) return;
    const body = $("showcaseModalBody");
    if (!body) return;
    const mine = !row.example && row.user_id && state.user && row.user_id === state.user.id;
    body.innerHTML = `
      <div class="modal-head">
        <div style="min-width:0;">
          <div class="sc-sheet-nick">${esc(row.nickname || "익명의 소장가")}${mine ? ' <span class="sc-sheet-sub">· 내 보석함</span>' : ""}${row.example ? ' <span class="sc-sheet-sub">· 예시</span>' : ""}</div>
          <div class="sc-sheet-sub">${esc(scBrandLine(row)) || "브랜드 비공개"} · ${scNum(row.item_count, (row.items || []).length)}점</div>
        </div>
        <button class="modal-close" data-close="showcaseModal" type="button" aria-label="닫기">✕</button>
      </div>
      <div class="sc-frame sc-frame-lg" data-theme="${row.theme === "dark" ? "dark" : "ivory"}" style="aspect-ratio:1 / ${scBoxAr(row)}">
        <div class="sc-silk" aria-hidden="true"></div>
        <div class="sc-scene">${scPiecesHtml(row.items)}</div>
      </div>
      <div class="sc-sheet-foot">
        <p class="sc-sheet-note">익명으로 공유된 보석함이에요. 금액과 실명은 공개되지 않습니다.</p>
        ${scLikeButtonHtml(row)}
      </div>`;
    openModal("showcaseModal");
  }

  /* ---------------------------------------------- 보석함 페이지 넘김
     내 보석함 | 보석함 구경을 나란히 두고 트랙을 옮깁니다.
       · 손으로 좌우로 밀면(스와이프) 페이지가 미끄러지듯 넘어갑니다.
       · 아래 점 두 개(● ○)를 눌러도 됩니다.
       · 편집 중(✏️)에는 제품 끌기와 겹치지 않게 넘기지 않습니다.
       · 브랜드 칩처럼 가로로 스크롤되는 곳에서 시작한 손짓은 그냥 넘깁니다. */
  const VP_PAGES = ["mine", "showcase"];
  const VP_AXIS = 10;    /* 가로·세로를 가르는 최소 이동 */
  const VP_RATIO = 1.3;  /* |dx| > |dy| * 1.3 일 때만 가로로 봅니다 */
  const VP_COMMIT = 42;  /* 손을 뗄 때 넘어가는 거리 */
  const VP_EDGE = 0.32;  /* 첫/마지막 페이지에서 더 밀었을 때의 저항 */

  let vpHeight = 0;

  function vpPageIndex() { return sc.pane === "showcase" ? 1 : 0; }

  /* 트랙 위치 — 페이지 폭이 트랙의 절반이라 한 장 넘기는 건 -50% 입니다. */
  function vpSetTrack(page, shiftPx) {
    const track = $("vaultTrack");
    if (!track) return;
    track.style.transform = `translate3d(calc(${-page * 50}% + ${Number(shiftPx) || 0}px), 0, 0)`;
  }

  /* 화면 아래(하단 내비 바로 위)까지 남는 높이 — 내용이 짧아도 페이저가 여기까지
     자리를 잡아야, 카드가 끝난 뒤의 하얀 여백을 눌러도 페이지 넘김 손짓이 들어옵니다. */
  function vpViewportFill(pager) {
    const y = window.pageYOffset || document.documentElement.scrollTop || 0;
    const top = pager.getBoundingClientRect().top + y;
    const nav = document.querySelector(".bottom-nav");
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const bottom = navRect && navRect.height ? navRect.top + y : y + (window.innerHeight || 0);
    return Math.max(0, Math.round(bottom - top));
  }

  /* 화면 높이를 지금 보이는 페이지에 맞춥니다 — 짧은 쪽에서 아래가 비지 않게.
     카드가 한 장뿐이라 내용이 화면보다 짧아도, 페이저는 화면 아래까지 넓게 자리를
     잡습니다. (내용 높이만큼만 잡으면 카드 아래 빈 여백이 페이저 밖으로 나가
     그 자리에서는 스와이프가 먹지 않습니다.) */
  function vpSyncHeight(force) {
    const pager = $("vaultPager");
    if (!pager) return;
    const pane = $(sc.pane === "showcase" ? "vaultShowcasePane" : "vaultMinePane");
    if (!pane) return;
    const contentH = Math.ceil(pane.getBoundingClientRect().height);
    if (!contentH) return;          /* 숨은 탭에서는 잰 높이가 0 — 그때는 건드리지 않습니다 */
    const h = Math.max(contentH, vpViewportFill(pager));
    if (!force && h === vpHeight) return;
    vpHeight = h;
    pager.style.height = `${h}px`;
  }

  /* 점 두 개 — 지금 페이지의 점만 금빛으로 채워집니다. */
  function vpSyncDots() {
    document.querySelectorAll(".vp-dot").forEach((b) => {
      const on = b.dataset.vaultPane === sc.pane;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
  }

  /* 페이지 내용이 커지고 작아질 때마다 높이를 다시 맞춥니다 (목록·피드·이미지). */
  let vpResizeObserver = null;

  function vpObserve() {
    if (window.ResizeObserver && !vpResizeObserver) {
      vpResizeObserver = new ResizeObserver(() => vpSyncHeight(false));
      [$("vaultMinePane"), $("vaultShowcasePane")].forEach((p) => { if (p) vpResizeObserver.observe(p); });
    }
    window.addEventListener("resize", () => vpSyncHeight(true));
    window.addEventListener("orientationchange", () => vpSyncHeight(true));
  }

  function bindVaultPager() {
    const pager = $("vaultPager");
    if (!pager) return;
    vpObserve();
    vpSyncHeight(true);
    vpSyncDots();

    /* 점 두 개 — 누르면 그 페이지로. */
    document.querySelectorAll(".vp-dot").forEach((b) => {
      b.addEventListener("click", () => {
        const want = b.dataset.vaultPane === "showcase" ? "showcase" : "mine";
        if (jbEditing) finishJbEditing();
        if (sc.pane !== want) scSetPane(want);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    /* 지금 이 화면에서 손짓을 받을 수 있는지 */
    const ready = () => {
      const shell = $("appShell");
      if (!shell || shell.classList.contains("hidden")) return false;
      if (document.querySelector(".modal-backdrop.open")) return false;
      return state.tab === "vault";
    };

    /* 손을 댄 곳에서 위로 올라가며, 가로로 스크롤되는 상자를 찾습니다 (브랜드 칩 등). */
    const innerScroller = (el) => {
      for (let n = el; n && n !== pager; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 2) {
          const ox = getComputedStyle(n).overflowX;
          if (ox === "auto" || ox === "scroll") return n;
        }
      }
      return null;
    };

    let id = null;
    let sx = 0;
    let sy = 0;
    let dx = 0;
    let dy = 0;
    let following = false;
    let swallowClick = false;

    /* 손짓을 받는 자리 — 페이저 안쪽은 물론, 카드가 끝난 뒤 페이저 아래에 남는
       빈 여백(탭 안쪽)까지. 하단 내비·헤더·입력칸·가로 스크롤 상자는 비켜 둡니다. */
    const vaultTab = $("tab-vault");
    const NO_SWIPE = ".bottom-nav, header, input, textarea, select, [contenteditable='true'], [data-no-swipe], .chips-scroll, .brand-chips, .quick-chips";
    const inSwipeZone = (t, e) => {
      if (!t) return false;
      if (t.closest("#vaultPager")) return true;
      /* 탭 안쪽의 빈 여백(카드 아래 등) */
      if (vaultTab && vaultTab.contains(t)) return !t.closest(NO_SWIPE);
      /* 컨테이너·본문의 아래쪽 여백까지 — 보석함 탭이 보이는 동안만, 하단 내비 위쪽만 */
      if (!(t === document.body || t === document.documentElement || t.classList.contains("container"))) return false;
      const nav = document.querySelector(".bottom-nav");
      const navRect = nav ? nav.getBoundingClientRect() : null;
      const navTop = navRect && navRect.height ? navRect.top : (window.innerHeight || 0);
      return !!e && e.clientY < navTop;
    };

    /* 페이저에만 붙이면 카드 아래 빈 여백에서 시작한 손짓을 놓칩니다 — 문서에서 받고,
       받을 자리인지 위의 inSwipeZone 으로 걸러 냅니다. */
    document.addEventListener("pointerdown", (e) => {
      id = null;
      following = false;
      dx = 0;
      dy = 0;
      if (!e.isPrimary) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (jbEditing) return;          /* 편집 중에는 제품 끌기가 먼저입니다 */
      if (!ready()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!inSwipeZone(t, e)) return;
      if (t && innerScroller(t)) return;
      id = e.pointerId;
      sx = e.clientX;
      sy = e.clientY;
      pager.classList.remove("is-dragging");
    });

    window.addEventListener("pointermove", (e) => {
      if (id === null || e.pointerId !== id) return;
      dx = e.clientX - sx;
      dy = e.clientY - sy;
      if (!following) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        /* 세로로 넘기는 중이면 이 손짓은 페이지 넘김이 아닙니다. */
        if (!(Math.abs(dx) > Math.abs(dy) * VP_RATIO && Math.abs(dx) > VP_AXIS)) {
          if (Math.abs(dy) > 8) id = null;
          return;
        }
        following = true;
        pager.classList.add("is-dragging");
        try { pager.setPointerCapture(id); } catch (err) { /* 캡처가 안 되어도 계속 */ }
        /* 밀리는 동안 반대쪽 내용이 보이도록 미리 그려 둡니다 */
        if (sc.pane === "mine" && dx < 0 && !sc.loaded && !sc.loading) {
          renderShowcase();
          scLoad(false);
        }
      }
      const page = vpPageIndex();
      let shift = dx;
      /* 첫 장에서 오른쪽 / 마지막 장에서 왼쪽은 손끝에 저항으로만 따라옵니다. */
      if ((page === 0 && dx > 0) || (page === VP_PAGES.length - 1 && dx < 0)) shift = dx * VP_EDGE;
      vpSetTrack(page, shift);
    }, { passive: true });

    const endPointer = (e) => {
      if (id === null || (e && e.pointerId !== id)) return;
      const wasFollowing = following;
      const page = vpPageIndex();
      id = null;
      following = false;
      pager.classList.remove("is-dragging");
      try {
        if (pager.hasPointerCapture && pager.hasPointerCapture(e.pointerId)) pager.releasePointerCapture(e.pointerId);
      } catch (err) { /* 이미 풀렸으면 그냥 넘어감 */ }
      if (!wasFollowing) { vpSetTrack(page, 0); return; }
      /* 밀고 난 뒤 남는 클릭 한 번은 삼킵니다 (제품 상세가 열리지 않게) */
      swallowClick = true;
      window.setTimeout(() => { swallowClick = false; }, 420);
      const firm = Math.abs(dx) > Math.abs(dy) * VP_RATIO && Math.abs(dx) > VP_COMMIT;
      let target = sc.pane;
      if (firm && dx < 0 && sc.pane === "mine") target = "showcase";
      else if (firm && dx > 0 && sc.pane === "showcase") target = "mine";
      if (target !== sc.pane) {
        scSetPane(target);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (firm && dx < 0 && sc.pane === "showcase") {
        /* 보석함 구경에서 한 번 더 왼쪽으로 밀면 다음 탭(룩북)으로 자연스럽게 이어집니다 */
        vpSetTrack(page, 0);
        switchTab("showroom");
      } else {
        /* 못 넘겼으면 제자리로 — 손을 뗀 자리에서 부드럽게 돌아갑니다 */
        vpSetTrack(page, 0);
      }
    };
    pager.addEventListener("pointerup", endPointer);
    pager.addEventListener("pointercancel", endPointer);
    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);

    document.addEventListener("click", (e) => {
      if (!swallowClick) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!t || !inSwipeZone(t, e)) return;
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }

  function scSetPane(pane) {
    const next = pane === "showcase" ? "showcase" : "mine";
    const changed = next !== sc.pane;
    sc.pane = next;
    /* 구경 화면을 벗어나면 닉네임 입력은 조용히 집어 둡니다. */
    if (next !== "showcase") scNickCloseEdit();
    /* transition 이 살아 있는 상태에서 위치만 바꾸면 그대로 미끄러집니다. */
    vpSetTrack(vpPageIndex(), 0);
    const mine = $("vaultMinePane");
    const show = $("vaultShowcasePane");
    /* 화면 밖 페이지는 읽히지도, 눌리지도 않게 */
    if (mine) { mine.setAttribute("aria-hidden", next === "mine" ? "false" : "true"); mine.inert = next !== "mine"; }
    if (show) { show.setAttribute("aria-hidden", next === "showcase" ? "false" : "true"); show.inert = next !== "showcase"; }
    vpSyncHeight(true);
    vpSyncDots();
    if (next === "mine") {
      /* 내 보석함으로 돌아오면 실크 화보를 다시 한 번 펼칩니다. */
      relayoutScene();
      if (changed) playBoxReveal();
    } else {
      renderShowcase();
      scLoad(false);
    }
  }

  /* ------------------------------------------------------------------ 시작 */
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
  window.WorthiqueApp = {
    refresh: () => loadAll().then(renderAll),
    state,
    // 화면 확인·디버깅용 (화면에 보이는 상태를 바꾸지 않는 점검 도구)
    debug: { applyTheme, getTheme, renderAiCandidates, applyAiCandidate, handleAiPhoto, renderAll, switchTab,
      jewelPlacement: () => normalizeJbPlaces(jbPlaces), restoreJbPlacesFromUser,
      appLockState: () => ({ enabled: lockEnabledFor(state.user), open: lockUi.open, mode: lockUi.mode, step: lockUi.step,
        fails: readLockGuard().fails, until: readLockGuard().until,
        bioAvailable: lockUi.bioAvailable, bioType: lockUi.bioType, bioBusy: lockUi.bioBusy, bioPromptAt: lockUi.bioPromptAt }) }
  };
})();
