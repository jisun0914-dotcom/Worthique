/**
 * Worthique (워티크) — AI 잡지 화보 쇼룸 (My Private Gallery)
 * ---------------------------------------------------------------------------
 * 보석함의 실제 제품 2~5점을 고르면, 그 제품 사진을 참고 이미지로 서버(Supabase Edge
 * Function `generate-showroom`)가 **한 장의 매거진 플랫레이 화보**를 만들어 줍니다.
 * 앱은 그 위에 얇은 골드/화이트 워드마크와 문구를 Canvas 로 얹어 저장·공유합니다.
 *
 *  · 진입   : 보석함 상단 `쇼룸` 버튼 (index.html)
 *  · 종류   : 제품 화보(AI 플랫레이, VIP) / 코디 룩북(무료 스트릿 룩북 9장)
 *             전환 스위치는 `AI 잡지 화보` 헤더 바로 아래, 미리보기 위에 있습니다.
 *  · 무드   : 샴페인 실크 / 화이트 대리석 / 블랙 벨벳 / 웜 스튜디오   (제품 화보)
 *  · 코디   : 상의·하의 색감 톤 + 상황(출근룩/데이트/하객룩/모임·디너/주말 캐주얼) (코디 룩북)
 *  · 무료   : 코디 룩북 탭은 AI 생성 없이, 고른 톤·상황에 맞춘 `추천 스트릿 룩북 (9)`
 *             3×3 갤러리를 앱 안에서 바로 보여 줍니다(API 비용 0원 · 로그인 없이 누구나 ·
 *             탭하면 크게 보기). 사진은 AI로 미리 만든 12장(samples/lookbooks/) 중에서
 *             순서만 바꿔 씁니다. 보석함 제품 0~2점은 선택이고, 브랜드가 코디 검색어에 들어갑니다.
 *  · 규격   : 피드·쓰레드 1080×1350 / 스토리 1080×1920            (제품 화보)
 *  · 표시   : 제품 화보 — 위쪽에는 문구 없이 사진만. 아래쪽 두 줄(기본값 — 큰 필기체 `Worthique`,
 *             작은 이탤릭 세리프 `Beyond Luxury, Into Assets.`)을 사용자가 고쳐 쓸 수 있습니다.
 *             가격은 화보에 넣지 않습니다(기본 비공개).
 *  · 레퍼런스: 코디 룩북에서는 고른 제품·톤으로 구글 이미지 검색을 새 탭에 열어 줍니다(무료 · 로그인 없이).
 *  · 비용   : 제품 화보는 이 기기 기준 하루 3회(관리자 10회) 생성. 남은 횟수를 화면에 표시.
 *  · VIP    : 제품 화보는 일반 사용자에게 **예시 화보**(samples/)만 보여 주고, 실제 생성은
 *             관리자(state.isAdmin === true)에게만 열려 있습니다.
 *             서버(generate-showroom)도 worthique_admins 로 한 번 더 막습니다.
 *
 * 사진은 서버로 보내 화보를 만들 때만 쓰이고, 그 외에는 이 기기 안에만 있습니다.
 * app.js 를 수정하지 않고 붙일 수 있게 따로 둔 파일입니다.
 */
(function () {
  "use strict";

  /* ================================================================ 설정 */
  const CFG = window.WORTHIQUE_CONFIG || {};
  const ENDPOINT = String(CFG.SUPABASE_URL || "").replace(/\/+$/, "") + "/functions/v1/generate-showroom";
  const ANON_KEY = String(CFG.SUPABASE_ANON_KEY || "");

  const STORE_KEY = "worthique_showroom_ai_v1";
  const QUOTA_KEY = "worthique_showroom_quota_v1";

  const DAILY_LIMIT = 3;      // 일반 사용자 — 하루 3회
  const ADMIN_LIMIT = 10;     // 관리자(지선님) — 하루 10회

  /* ---- VIP 잠금 (일반 사용자) ----------------------------------------
     실제 AI 생성은 관리자만. 일반 사용자에게는 무드별 예시 화보(제품 화보)와
     고급 룩북 예시(코디 룩북)를 보여 주고 `VIP 멤버십 (정식 출시 후 오픈)` 안내만 띄웁니다.
     서버도 같은 기준으로 막습니다. */
  const SAMPLES = {
    silk: "samples/showroom-silk.jpg",
    marble: "samples/showroom-marble.jpg",
    velvet: "samples/showroom-velvet.jpg",
    editorial: "samples/showroom-editorial.jpg"
  };
  /* ---- 무료 스트릿 룩북 12장 -------------------------------------------
     AI로 미리 만들어 둔 저작권 걱정 없는 이미지(samples/lookbooks/).
     상의·하의 톤·상황 태그로 지금 고른 조합과 가장 가까운 9장을 골라
     3×3 으로 바로 보여 줍니다 — 서버 호출도, 비용도 없습니다. */
  const FREE_LOOKBOOK_DIR = "samples/lookbooks/";
  const FREE_LOOKBOOK_SLOTS = 9;
  const LOOKBOOKS = [
    { id: "lb-01", file: "lb-01.jpg", top: ["ivory"], bottom: ["denim"], occ: ["weekend"],
      alt: "올리브 야상에 아이보리 터틀넥, 데님 — 가을 파리 골목" },
    { id: "lb-02", file: "lb-02.jpg", top: ["beige"], bottom: ["black"], occ: ["office"],
      alt: "카멜 더블 코트에 베이지 니트, 블랙 슬랙스 — 출근룩" },
    { id: "lb-03", file: "lb-03.jpg", top: ["ivory"], bottom: ["ivory"], occ: ["guest", "office"],
      alt: "아이보리 트위드 재킷과 아이보리 와이드 팬츠 — 하객룩" },
    { id: "lb-04", file: "lb-04.jpg", top: ["black"], bottom: ["denim"], occ: ["date", "weekend"],
      alt: "블랙 블레이저에 블랙 니트, 생지 데님 — 저녁 카페" },
    { id: "lb-05", file: "lb-05.jpg", top: ["silver"], bottom: ["grey"], occ: ["office", "weekend"],
      alt: "그레이 캐시미어 니트와 그레이 와이드 팬츠 — 출근룩" },
    { id: "lb-06", file: "lb-06.jpg", top: ["beige"], bottom: ["black"], occ: ["date"],
      alt: "베이지 트렌치코트에 블랙 새틴 스커트 — 데이트" },
    { id: "lb-07", file: "lb-07.jpg", top: ["pastel"], bottom: ["ivory"], occ: ["dinner", "date"],
      alt: "네이비 실크 블라우스와 아이보리 새틴 스커트 — 디너" },
    { id: "lb-08", file: "lb-08.jpg", top: ["black"], bottom: ["beige"], occ: ["dinner", "office"],
      alt: "블랙 터틀넥에 카멜 와이드 팬츠, 롱 코트 — 갤러리" },
    { id: "lb-09", file: "lb-09.jpg", top: ["ivory"], bottom: ["beige"], occ: ["guest", "date"],
      alt: "크림 블라우스에 카멜 플리츠 스커트 — 가든 웨딩" },
    { id: "lb-10", file: "lb-10.jpg", top: ["beige"], bottom: ["denim"], occ: ["weekend"],
      alt: "카멜 니트 카디건에 빈티지 데님 — 주말 마켓" },
    { id: "lb-11", file: "lb-11.jpg", top: ["silver"], bottom: ["black"], occ: ["dinner", "date"],
      alt: "그레이 테일러드 재킷에 블랙 슬랙스 — 도심 저녁" },
    { id: "lb-12", file: "lb-12.jpg", top: ["pastel"], bottom: ["grey"], occ: ["office", "guest"],
      alt: "파우더 블루 셔츠에 그레이 슬랙스, 네이비 재킷 — 출근룩" }
  ];
  /* samples/ 는 이 스크립트와 같은 폴더 기준 — 앱이 어떤 경로에 올라가도 찾습니다. */
  const SCRIPT_DIR = (function () {
    try {
      const s = document.currentScript;
      if (s && s.src) return s.src.replace(/[^/]*$/, "");
    } catch (e) { /* 무시 */ }
    return "";
  })();
  const VIP_CARD_TEXT = "내 보석함 명품들로 나만의 매거진 화보를 만들어 보세요. 정식 출시 후 VIP 멤버십에서 이용할 수 있습니다.";
  const VIP_BUTTON_TEXT = "VIP 멤버십 (정식 출시 후 오픈)";
  const VIP_NOTICE = "Worthique VIP 혜택 — AI 매거진 화보 · 인상 전 막차 알림 · 영수증 금고. 정식 출시 후 멤버십에서 이용할 수 있어요.";
  const ITEM_IMAGE_MAX_SIDE = 640;   // 서버로 보내는 제품 사진 크기
  const REQUEST_TIMEOUT_MS = 120000;

  const SERIF = '"Cormorant Garamond","Noto Serif KR","Noto Serif CJK KR","Hahmlet",Georgia,serif';
  const SANS = '"Pretendard",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
  /* 화보 글꼴 — 앱에 함께 넣은 파일(fonts/)이라 인터넷이 없어도 그려집니다. */
  const SCRIPT = '"Great Vibes","Snell Roundhand","Segoe Script","Brush Script MT",cursive';
  const KR_SERIF = '"Worthique Serif KR","Noto Serif KR","Noto Serif CJK KR","Noto Serif CJK KR","AppleMyungjo","Nanum Myeongjo",serif';
  const hasHangul = (t) => /[가-힣]/.test(String(t || ""));

  const SIZES = {
    feed: { w: 1080, h: 1350, label: "피드 · 쓰레드", spec: "1080 × 1350", aspect: "4:5" },
    story: { w: 1080, h: 1920, label: "스토리", spec: "1080 × 1920", aspect: "9:16" }
  };

  /* 화보 하단 슬로건 — 브랜드 슬로건을 고급 이탤릭 세리프로, 자간 넉넉히. */
  const SLOGAN = "Beyond Luxury, Into Assets.";
  const SLOGAN_SIZE = 21;    // 1080px 기준 글자 크기
  const SLOGAN_TRACK = 2.8;  // 자간(px)

  /* 화보 아래 두 줄의 기본값 — 사용자가 UI에서 자유롭게 고칠 수 있습니다. */
  const LINE1_DEFAULT = "Worthique";
  const LINE2_DEFAULT = SLOGAN;
  const LINE1_LEGACY = "My Private Gallery";        // 옛 기본값(자동 이전)
  const LINE2_LEGACY = "2026년, 나의 작은 컬렉션";

  const MOODS = [
    {
      id: "silk", name: "샴페인 실크", en: "Champagne Silk",
      tip: "부드러운 새틴 위, 따뜻한 빛",
      pal: { bg1: "#F7EDDD", bg2: "#E2C9A6", glow: "#FFF9EF", ink: "#3B2E1E", sub: "#7A684F", gold: "#A8874F", line: "rgba(168,135,79,0.42)" }
    },
    {
      id: "marble", name: "화이트 대리석", en: "White Marble",
      tip: "깨끗한 대리석, 밝은 자연광",
      pal: { bg1: "#FFFFFF", bg2: "#E8EAE9", glow: "#FFFFFF", ink: "#24282B", sub: "#858B8D", gold: "#8E8577", line: "rgba(120,124,124,0.34)" }
    },
    {
      id: "velvet", name: "블랙 벨벳", en: "Black Velvet",
      tip: "깊은 벨벳, 극적인 조명",
      pal: { bg1: "#1D1712", bg2: "#090807", glow: "#4A3524", ink: "#F3E7D4", sub: "#C3B096", gold: "#C9A56C", line: "rgba(201,165,108,0.40)" }
    },
    {
      id: "editorial", name: "웜 스튜디오", en: "Warm Studio",
      tip: "베이지 스튜디오, 부드러운 그림자",
      pal: { bg1: "#F2E7D6", bg2: "#D8C5AA", glow: "#FFF6E7", ink: "#2E2418", sub: "#7C6A54", gold: "#9A7642", line: "rgba(154,118,66,0.36)" }
    }
  ];

  /* ---- 화보 종류 -----------------------------------------------------
     `제품 화보`(플랫레이, 기존)과 `코디 룩북`(내 명품을 실제로 착용한 매거진 룩북).
     코디 룩북은 VIP 전용 — 실제 생성은 관리자만, 일반 사용자는 예시 룩북을 봅니다. */
  const MODES = [
    { id: "flatlay", name: "제품 화보", desc: "플랫레이" },
    { id: "lookbook", name: "코디 룩북", desc: "스트릿 룩북" }
  ];

  /* 코디 룩북 — 상의 색감 톤 */
  const TOP_TONES = [
    { id: "ivory", name: "아이보리·화이트", chip: "#F2ECDF", ring: "#D6CCB8" },
    { id: "black", name: "블랙·차콜", chip: "#26262A", ring: "#4A4A50" },
    { id: "beige", name: "베이지·카멜", chip: "#C6A379", ring: "#A98357" },
    { id: "silver", name: "그레이·실버", chip: "#B7BCC1", ring: "#969CA2" },
    { id: "pastel", name: "파스텔·네이비", chip: "#8CA3C2", ring: "#6B84A6" }
  ];

  /* 코디 룩북 — 하의 색감 톤 */
  const BOTTOM_TONES = [
    { id: "black", name: "블랙·차콜", chip: "#26262A", ring: "#4A4A50" },
    { id: "denim", name: "생지·데님", chip: "#3C5372", ring: "#2C3E58" },
    { id: "ivory", name: "아이보리·크림", chip: "#EFE6D6", ring: "#D4C9B5" },
    { id: "beige", name: "베이지·브라운", chip: "#997757", ring: "#7E6042" },
    { id: "grey", name: "그레이", chip: "#8B8F94", ring: "#72767B" }
  ];

  /* 코디 룩북 — 상황(Occasion) */
  const OCCASIONS = [
    { id: "office", name: "출근룩", en: "Office" },
    { id: "date", name: "데이트", en: "Date" },
    { id: "guest", name: "하객룩", en: "Guest" },
    { id: "dinner", name: "모임·디너", en: "Dinner" },
    { id: "weekend", name: "주말 캐주얼", en: "Weekend" }
  ];

  /* 코디 룩북 — 담을 제품은 1~4점 (제품 화보는 2~5점) */
  const ITEM_RANGE = {
    flatlay: { min: 2, max: 5 },
    lookbook: { min: 0, max: 2 }   // 코디 룩북 — 제품은 선택(0~2점), 코디 검색어에만 쓰임
  };

  /* ================================================================ 상태 */
  const settings = {
    mode: "flatlay",        // flatlay(제품 화보) | lookbook(코디 룩북)
    title: LINE1_DEFAULT,
    subtitle: LINE2_DEFAULT,
    mood: "silk",
    topTone: "ivory",       // 코디 룩북 — 상의 색감
    bottomTone: "denim",    // 코디 룩북 — 하의 색감 (예시 룩북과 같은 톤)
    occasion: "weekend",    // 코디 룩북 — 상황
    ratio: "feed",
    order: null,           // 제품 화보에 담은 제품 id (null = 아직 고르지 않음 → 앞의 3점)
    lookOrder: []          // 코디 룩북에 담은 제품 id (선택 · 0~2점)
  };

  const ui = {
    built: false, el: {}, canvas: null, ctx: null,
    generated: null,       // { dataUrl, img, mood, ratio, model }
    busy: false, stepTimer: null, stepIndex: 0,
    imgCache: new Map(), fontsReady: false, renderSeq: 0
  };

  /* ================================================================ 저장 */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return;
      if (typeof o.title === "string") settings.title = fixBrandSpelling(o.title.slice(0, 30));
      if (typeof o.subtitle === "string") settings.subtitle = o.subtitle.slice(0, 60);
      /* 이 기기에 남아 있는 옛 기본값은 새 기본 문구로 자연스럽게 옮깁니다. */
      if (settings.title.trim() === LINE1_LEGACY) settings.title = LINE1_DEFAULT;
      if (settings.subtitle.trim() === LINE2_LEGACY) settings.subtitle = LINE2_DEFAULT;
      if (MOODS.some((m) => m.id === o.mood)) settings.mood = o.mood;
      if (MODES.some((m) => m.id === o.mode)) settings.mode = o.mode;
      if (TOP_TONES.some((t) => t.id === o.topTone)) settings.topTone = o.topTone;
      if (BOTTOM_TONES.some((t) => t.id === o.bottomTone)) settings.bottomTone = o.bottomTone;
      if (OCCASIONS.some((t) => t.id === o.occasion)) settings.occasion = o.occasion;
      if (SIZES[o.ratio]) settings.ratio = o.ratio;
      if (Array.isArray(o.order)) settings.order = o.order.filter((x) => typeof x === "string");
      if (Array.isArray(o.lookOrder)) settings.lookOrder = o.lookOrder.filter((x) => typeof x === "string");
    } catch (e) { /* 깨진 값이면 기본값으로 */ }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        title: settings.title, subtitle: settings.subtitle,
        mode: settings.mode, mood: settings.mood, ratio: settings.ratio,
        order: settings.order, lookOrder: settings.lookOrder,
        topTone: settings.topTone, bottomTone: settings.bottomTone, occasion: settings.occasion
      }));
    } catch (e) { /* 저장이 막혀도 화면은 동작 */ }
  }

  /* ============================================================== 하루 한도 */
  function todayKey() {
    return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  function quotaKey() {
    const state = appState();
    const who = String((state.user && state.user.email) || "").toLowerCase().trim();
    return QUOTA_KEY + (who ? ":" + who : "");
  }

  function isAdmin() {
    return !!(appState().isAdmin);
  }

  /* 관리자 여부는 로그인 직후 비동기로 확인됩니다. 그 사이에 쇼룸을 열어
     VIP 화면이 먼저 떴다면, 확인이 끝난 뒤 한 번만 다시 그립니다. */
  function recheckAdminSoon() {
    if (isAdmin()) return;
    clearTimeout(recheckAdminSoon._t);
    recheckAdminSoon._t = setTimeout(() => {
      if (!isAdmin()) return;
      if (!isVisible()) return;
      applyVipChrome();
      renderStage();
    }, 1600);
  }

  /* 쇼룸 탭이 화면에 떠 있는지 */
  function isVisible() {
    const pane = document.getElementById("tab-showroom");
    return !!(pane && pane.classList.contains("active"));
  }

  function sampleSrc(mood) {
    return SCRIPT_DIR + (SAMPLES[mood] || SAMPLES.silk);
  }

  function isLookbook() {
    return settings.mode === "lookbook";
  }

  function itemRange() {
    return ITEM_RANGE[isLookbook() ? "lookbook" : "flatlay"];
  }

  /* ---- 코디 레퍼런스 (구글 이미지) ---------------------------------------
     외국인 스트릿 룩북을 앱 안으로 긁어오지 않습니다 (저작권·초상권 문제 없음).
     고른 제품 브랜드 영문명 + 상하의 색감 + 상황 + 스트릿 룩북 키워드로
     로그인 없이 바로 열리는 구글 이미지 검색 페이지만 새 탭으로 열어 줍니다. */
  const TOP_TONE_EN = {
    ivory: "ivory knit", black: "black top", beige: "beige knit",
    silver: "grey top", pastel: "pastel blouse"
  };
  const BOTTOM_TONE_EN = {
    black: "black trousers", denim: "blue jeans", ivory: "ivory trousers",
    beige: "beige trousers", grey: "grey trousers"
  };
  const OCCASION_EN = {
    office: "office outfit", date: "date night outfit", guest: "wedding guest outfit",
    dinner: "dinner outfit", weekend: "casual outfit"
  };

  /* 브랜드 한글명 → 영문명 (brands.js 의 목록). 목록에 없는 한글 브랜드는 건너뜁니다. */
  function brandEn(b) {
    const s = String(b || "").trim();
    if (!s) return "";
    const list = Array.isArray(window.WORTHIQUE_BRANDS) ? window.WORTHIQUE_BRANDS : [];
    const hit = list.find((x) => x && (x.name === s || String(x.en || "").toLowerCase() === s.toLowerCase()));
    if (hit) return String(hit.en || "");
    return hasHangul(s) ? "" : s;
  }

  function pinKeywords() {
    const brands = [];
    selectedItems().forEach((it) => {
      const en = brandEn(it.brand);
      if (en && brands.indexOf(en) < 0 && brands.length < 2) brands.push(en);
    });
    const words = brands.concat([
      TOP_TONE_EN[settings.topTone] || "",
      BOTTOM_TONE_EN[settings.bottomTone] || "",
      OCCASION_EN[settings.occasion] || "",
      "street style lookbook"
    ]).filter(Boolean);
    return words;
  }

  function googleImageUrl() {
    return "https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(pinKeywords().join(" "));
  }

  function syncPinLink() {
    if (!ui.el.pin) return;
    ui.el.pin.href = googleImageUrl();
    if (ui.el.pinHint) ui.el.pinHint.textContent = pinKeywords().join(" · ");
  }

  function toneName(list, id) {
    const t = list.find((x) => x.id === id);
    return t ? t.name : "";
  }

  function occasionOf(id) {
    return OCCASIONS.find((o) => o.id === id) || OCCASIONS[0];
  }

  /* ---- 무료 룩북 정렬 ----------------------------------------------------
     상의 톤 일치 100 · 하의 톤 일치 100 · 상황 일치 60,
     같은 계열(아이보리↔베이지, 블랙↔그레이 …)은 18 을 더해 가까운 순서를 만듭니다.
     점수가 같을 때는 고른 조합마다 조금씩 다른 순서가 되도록 고정된 회전값을 씁니다. */
  const TOP_FAMILY = { ivory: "light", beige: "light", black: "dark", silver: "neutral", pastel: "cool" };
  const BOTTOM_FAMILY = { ivory: "light", beige: "light", black: "dark", denim: "blue", grey: "neutral" };

  function lookSalt() {
    const s = settings.topTone + "|" + settings.bottomTone + "|" + settings.occasion;
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % LOOKBOOKS.length;
  }

  function rankedLookbooks() {
    const topFam = TOP_FAMILY[settings.topTone];
    const bottomFam = BOTTOM_FAMILY[settings.bottomTone];
    const salt = lookSalt();
    return LOOKBOOKS.map((lk, i) => {
      let score = 0;
      if (lk.top.indexOf(settings.topTone) >= 0) score += 100;
      else if (lk.top.some((t) => TOP_FAMILY[t] === topFam)) score += 18;
      if (lk.bottom.indexOf(settings.bottomTone) >= 0) score += 100;
      else if (lk.bottom.some((b) => BOTTOM_FAMILY[b] === bottomFam)) score += 18;
      if (lk.occ.indexOf(settings.occasion) >= 0) score += 60;
      return { lk, score, tie: (i - salt + LOOKBOOKS.length) % LOOKBOOKS.length };
    }).sort((a, b) => b.score - a.score || a.tie - b.tie).map((x) => x.lk);
  }

  function freeLookbookUrl(lk) {
    return SCRIPT_DIR + FREE_LOOKBOOK_DIR + lk.file;
  }

  /* 무료 섹션 — 고른 톤·상황에 맞춘 9장을 3×3 으로 다시 그립니다. */
  function renderFree() {
    if (!ui.el.secFree) return;
    ui.el.secFree.hidden = !isLookbook();
    if (!isLookbook()) return;

    const ranked = rankedLookbooks().slice(0, FREE_LOOKBOOK_SLOTS);
    if (ui.el.freeCount) ui.el.freeCount.textContent = "(" + ranked.length + ")";
    if (ui.el.freeTags) {
      ui.el.freeTags.textContent = [
        toneName(TOP_TONES, settings.topTone),
        toneName(BOTTOM_TONES, settings.bottomTone),
        occasionOf(settings.occasion).name
      ].filter(Boolean).join(" · ");
    }
    if (ui.el.freeGrid) {
      ui.el.freeGrid.innerHTML = ranked.map((lk) => `
        <button type="button" class="sr-free-item" data-lb="${escHtml(lk.id)}"
          aria-label="${escHtml(lk.alt)} — 크게 보기">
          <img src="${escHtml(freeLookbookUrl(lk))}" alt="${escHtml(lk.alt)}"
            loading="lazy" decoding="async" />
        </button>`).join("");
    }
  }

  /* 무료 룩북 크게 보기 — 라이트박스 */
  function openLightbox(id) {
    const lk = LOOKBOOKS.find((x) => x.id === id);
    if (!lk || !ui.el.lightbox) return;
    ui.el.lbImg.src = freeLookbookUrl(lk);
    ui.el.lbImg.alt = lk.alt;
    if (ui.el.lbCap) ui.el.lbCap.textContent = lk.alt;
    ui.el.lightbox.hidden = false;
    document.body.classList.add("sr-lb-open");
    try { ui.el.lbClose.focus({ preventScroll: true }); } catch (e) { /* 무시 */ }
  }

  function closeLightbox() {
    if (!ui.el.lightbox || ui.el.lightbox.hidden) return;
    ui.el.lightbox.hidden = true;
    document.body.classList.remove("sr-lb-open");
    if (ui.el.lbImg) ui.el.lbImg.removeAttribute("src");
  }

  function limitCount() {
    return isAdmin() ? ADMIN_LIMIT : DAILY_LIMIT;
  }

  function readQuota() {
    try {
      const o = JSON.parse(localStorage.getItem(quotaKey()) || "null");
      if (o && o.date === todayKey() && Number.isFinite(Number(o.used))) {
        return { date: o.date, used: Math.max(0, Number(o.used)) };
      }
    } catch (e) { /* 무시 */ }
    return { date: todayKey(), used: 0 };
  }

  function remaining() {
    return Math.max(0, limitCount() - readQuota().used);
  }

  function spendOne() {
    const q = readQuota();
    q.used += 1;
    q.date = todayKey();
    try { localStorage.setItem(quotaKey(), JSON.stringify(q)); } catch (e) { /* 무시 */ }
    paintLimit();
  }

  function limitText() {
    const limit = limitCount();
    const left = remaining();
    return (isAdmin() ? "관리자 · " : "") + "오늘 " + left + "/" + limit + "회 남음";
  }

  /* ============================================================ 데이터 접근 */
  function appState() {
    return (window.WorthiqueApp && window.WorthiqueApp.state) || {};
  }

  function vaultItems() {
    const list = appState().items;
    return Array.isArray(list) ? list.filter((it) => it && it.id) : [];
  }

  function findItem(id) {
    return vaultItems().find((it) => it.id === id) || null;
  }

  function photoUrlFor(it) {
    const p = it && it.photo_path;
    if (!p) return "";
    if (/^(data:image\/|https?:\/\/|blob:)/i.test(p)) return p;
    const urls = appState().urls || {};
    return urls[p] || "";
  }

  function brandText(b) {
    const s = String(b || "").trim();
    if (!s) return "";
    return /[가-힣]/.test(s) ? s : s.toUpperCase();
  }

  /* 컬렉션 제목에 브랜드 이름을 직접 적었을 때, 한 글자 빠지거나 바뀐
     흔한 오타(Wortique · Worthiq · Worthuque …)를 Worthique 로 바로잡습니다.
     그 밖의 글은 사용자가 쓴 그대로 둡니다. */
  const BRAND_WORD = "Worthique";

  function editDistance(a, b) {
    const m = a.length, n = b.length;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(
          prev[j] + 1,
          cur[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
      }
      prev = cur;
    }
    return prev[n];
  }

  function fixBrandSpelling(text) {
    const s = String(text == null ? "" : text);
    if (!/[A-Za-z]{6,}/.test(s)) return s;
    const target = BRAND_WORD.toLowerCase();
    return s.replace(/[A-Za-z]{6,}/g, (word) => {
      const low = word.toLowerCase();
      if (low === target) return BRAND_WORD;
      if (!low.startsWith("wor")) return word;
      const near = Math.abs(low.length - target.length) <= 1 && editDistance(low, target) <= 1;
      return near ? BRAND_WORD : word;
    });
  }

  /* ================================================================ 유틸 */
  function escHtml(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function toast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.remove("show"), 2800);
  }

  function ensureFonts() {
    if (ui.fontsReady) return Promise.resolve();
    const jobs = [];
    try {
      if (document.fonts && document.fonts.load) {
        jobs.push(document.fonts.load('500 64px "Cormorant Garamond"'));
        jobs.push(document.fonts.load('600 40px "Cormorant Garamond"'));
        jobs.push(document.fonts.load('italic 500 48px "Cormorant Garamond"', SLOGAN));
        jobs.push(document.fonts.load('italic 500 24px "Cormorant Garamond"', SLOGAN));
        jobs.push(document.fonts.load('400 64px "Great Vibes"', "Worthique"));
        jobs.push(document.fonts.load('300 20px "Worthique Serif KR"', "나의 보석함"));
      }
      if (document.fonts && document.fonts.ready) jobs.push(document.fonts.ready);
    } catch (e) { /* 폰트 실패는 치명적이지 않음 */ }
    return Promise.all(jobs).catch(() => {}).then(() => { ui.fontsReady = true; });
  }

  /* ============================================================== 세션 토큰 */
  function sessionTokens() {
    const out = [];
    try {
      const url = String(CFG.SUPABASE_URL || "");
      const ref = (url.match(/\/\/([a-z0-9]+)\.supabase\.co/i) || [])[1] || "";
      const groups = {};
      const consider = (k) => {
        const m = String(k || "").match(/^(sb-.*-auth-token)(?:\.(\d+))?$/);
        if (!m) return;
        const g = m[1];
        groups[g] = groups[g] || { whole: null, chunks: {} };
        try {
          if (m[2] === undefined) groups[g].whole = localStorage.getItem(k);
          else groups[g].chunks[Number(m[2])] = localStorage.getItem(k) || "";
        } catch (e) { /* 무시 */ }
      };
      if (ref) consider("sb-" + ref + "-auth-token");
      for (let i = 0; i < localStorage.length; i++) consider(localStorage.key(i));

      Object.keys(groups).forEach((g) => {
        const rec = groups[g];
        let raw = rec.whole;
        if (!raw) {
          const idx = Object.keys(rec.chunks).map(Number).sort((a, b) => a - b);
          raw = idx.map((i) => rec.chunks[i]).join("");
        }
        if (!raw) return;
        try {
          const o = JSON.parse(raw);
          const s = o && (o.access_token ? o : (o.currentSession || o.session || null));
          if (s && s.access_token) out.push({ token: String(s.access_token), expiresAt: Number(s.expires_at || 0) });
        } catch (e) { /* 청크가 깨졌으면 넘어감 */ }
      });
    } catch (e) { /* localStorage 접근 불가 */ }
    return out;
  }

  function accessToken() {
    const list = sessionTokens();
    if (!list.length) return "";
    // 만료되지 않은 토큰을 먼저, 없으면 마지막 것 (서버가 401 로 알려 줌)
    const now = Math.floor(Date.now() / 1000);
    const fresh = list.find((t) => !t.expiresAt || t.expiresAt > now + 30);
    return (fresh || list[list.length - 1]).token;
  }

  /* ============================================================== 이미지 */
  function loadImage(url) {
    if (!url) return Promise.resolve(null);
    const hit = ui.imgCache.get(url);
    if (hit) return hit.promise;

    const rec = { promise: null, ok: null, at: Date.now() };
    rec.promise = new Promise((resolve) => {
      let settled = false;
      const done = (img) => {
        if (settled) return;
        settled = true;
        rec.ok = !!img;
        rec.at = Date.now();
        resolve(img || null);
      };
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => done(img);
      img.onerror = () => {
        if (typeof fetch !== "function") return done(null);
        fetch(url, { mode: "cors", cache: "force-cache" })
          .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("http " + r.status))))
          .then((blob) => {
            const objUrl = URL.createObjectURL(blob);
            const img2 = new Image();
            img2.onload = () => done(img2);
            img2.onerror = () => { try { URL.revokeObjectURL(objUrl); } catch (e) {} done(null); };
            img2.src = objUrl;
          })
          .catch(() => done(null));
      };
      img.src = url;
    });
    ui.imgCache.set(url, rec);
    return rec.promise;
  }

  function forgetStaleFailures() {
    ui.imgCache.forEach((rec, url) => {
      if (rec.ok === false && Date.now() - rec.at > 45000) ui.imgCache.delete(url);
    });
  }

  /* 제품 사진 한 장을 서버로 보낼 JPEG(base64)로 만듭니다. */
  async function itemImageFor(it) {
    const url = photoUrlFor(it);
    let img = url ? await loadImage(url) : null;
    if (!img) return null;

    const draw = (source) => {
      const iw = source.width || source.naturalWidth;
      const ih = source.height || source.naturalHeight;
      if (!iw || !ih) return null;
      const k = Math.min(1, ITEM_IMAGE_MAX_SIDE / Math.max(iw, ih));
      const w = Math.max(1, Math.round(iw * k));
      const h = Math.max(1, Math.round(ih * k));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const cx = c.getContext("2d");
      cx.fillStyle = "#FFFFFF";
      cx.fillRect(0, 0, w, h);
      cx.drawImage(source, 0, 0, w, h);
      return c.toDataURL("image/jpeg", 0.82);
    };

    try {
      return draw(img);
    } catch (e) {
      // 사진 서버가 CORS 헤더를 주지 않아 캔버스가 오염된 경우 — blob 으로 다시 받아 그립니다.
      try {
        const res = await fetch(url, { mode: "cors", cache: "force-cache" });
        if (!res.ok) return null;
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        const img2 = await new Promise((resolve) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => resolve(null);
          im.src = objUrl;
        });
        try {
          return img2 ? draw(img2) : null;
        } finally {
          try { URL.revokeObjectURL(objUrl); } catch (err) {}
        }
      } catch (err) {
        return null;
      }
    }
  }

  /* ============================================================ 글자 도구 */
  function setFont(ctx, weight, size, family, style) {
    ctx.font = (style ? style + " " : "") + weight + " " + Math.round(size * 10) / 10 + "px " + family;
  }

  function measureTracked(ctx, text, spacing) {
    const chars = Array.from(String(text));
    let w = 0;
    chars.forEach((c, i) => { w += ctx.measureText(c).width + (i < chars.length - 1 ? spacing : 0); });
    return w;
  }

  function drawTracked(ctx, text, x, y, o) {
    const size = o.size || 16;
    const spacing = o.spacing || 0;
    setFont(ctx, o.weight || 600, size, o.family || SANS, o.style);
    ctx.fillStyle = o.color || "#000";
    let str = String(text || "");
    if (!str) return 0;
    if (o.maxW) {
      while (str.length > 1 && measureTracked(ctx, str, spacing) > o.maxW) str = str.slice(0, -1);
      if (str !== String(text || "")) str = str.replace(/\s+$/, "") + "…";
    }
    const total = measureTracked(ctx, str, spacing);
    let cx = o.align === "center" ? x - total / 2 : o.align === "right" ? x - total : x;
    ctx.textAlign = "left";
    Array.from(str).forEach((c) => {
      ctx.fillText(c, cx, y);
      cx += ctx.measureText(c).width + spacing;
    });
    return total;
  }

  function clampText(ctx, text, maxW) {
    let str = String(text || "");
    if (!str || ctx.measureText(str).width <= maxW) return str;
    while (str.length > 1 && ctx.measureText(str + "…").width > maxW) str = str.slice(0, -1);
    return str.replace(/\s+$/, "") + "…";
  }

  /* ============================================================ 캔버스 */
  function moodOf(id) {
    return MOODS.find((m) => m.id === id) || MOODS[0];
  }

  function drawBackdrop(ctx, pal, W, H) {
    const g = ctx.createLinearGradient(0, 0, W * 0.25, H);
    g.addColorStop(0, pal.bg1);
    g.addColorStop(1, pal.bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W * 0.5, H * 0.16, 0, W * 0.5, H * 0.16, W * 0.95);
    glow.addColorStop(0, pal.glow);
    glow.addColorStop(1, "rgba(255,255,255,0)");
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // 실크 — 부드러운 새틴 결 (넓고 흐린 빛의 접힘)
    if (pal === MOODS[0].pal) {
      ctx.save();
      ctx.lineCap = "round";
      for (let i = 0; i < 4; i++) {
        const y = H * (0.2 + i * 0.2);
        ctx.beginPath();
        ctx.moveTo(-90, y + 50);
        ctx.bezierCurveTo(W * 0.26, y - 140, W * 0.62, y + 150, W + 90, y - 40);
        ctx.strokeStyle = "rgba(255,255,255,0.26)";
        ctx.lineWidth = 60;
        ctx.shadowColor = "rgba(255,255,255,0.40)";
        ctx.shadowBlur = 70;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-90, y + 120);
        ctx.bezierCurveTo(W * 0.26, y - 60, W * 0.62, y + 210, W + 90, y + 20);
        ctx.strokeStyle = "rgba(146,110,64,0.085)";
        ctx.lineWidth = 80;
        ctx.shadowColor = "rgba(120,88,48,0.14)";
        ctx.shadowBlur = 80;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 대리석 — 가늘고 불규칙한 결 (고정 시드 난수로 매번 같은 그림)
    if (pal === MOODS[1].pal) {
      ctx.save();
      ctx.lineCap = "round";
      let seed = 20261206;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < 6; i++) {
        let x = -140 + i * 215 + (rnd() - 0.5) * 90;
        let y = -40 - rnd() * 80;
        ctx.beginPath();
        ctx.moveTo(x, y);
        while (y < H + 40) {
          const nx = x + (rnd() - 0.4) * 100;
          const ny = y + 55 + rnd() * 120;
          ctx.quadraticCurveTo(x + (rnd() - 0.5) * 46, y + 32, nx, ny);
          x = nx;
          y = ny;
        }
        const strong = rnd() > 0.62;
        ctx.strokeStyle = strong ? "rgba(112,120,122,0.22)" : "rgba(118,126,128,0.10)";
        ctx.lineWidth = strong ? 1.8 : 0.8;
        ctx.stroke();
      }
      // 짧은 잔결
      for (let i = 0; i < 4; i++) {
        const x = rnd() * W;
        const y = rnd() * H;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 24 + rnd() * 30, y + 18, x + 40 + rnd() * 50, y + 60 + rnd() * 50);
        ctx.strokeStyle = "rgba(118,126,128,0.10)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 벨벳 — 은은한 결
    if (pal === MOODS[2].pal) {
      ctx.save();
      ctx.globalAlpha = 0.10;
      for (let i = 0; i < 60; i++) {
        ctx.strokeStyle = i % 2 ? "#8A6A45" : "#000000";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, (H / 60) * i);
        ctx.lineTo(W, (H / 60) * i + 12);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /* 결과 사진을 프레임에 꽉 차게(cover) 그립니다. */
  function drawCover(ctx, img, W, H) {
    const iw = img.width || img.naturalWidth;
    const ih = img.height || img.naturalHeight;
    if (!iw || !ih) return;
    const k = Math.max(W / iw, H / ih);
    const dw = iw * k;
    const dh = ih * k;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }

  function regionLuminance(ctx, x, y, w, h) {
    try {
      const data = ctx.getImageData(Math.max(0, x | 0), Math.max(0, y | 0), Math.max(1, w | 0), Math.max(1, h | 0)).data;
      let sum = 0;
      let n = 0;
      for (let i = 0; i < data.length; i += 4 * 23) {
        sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        n++;
      }
      return n ? sum / n / 255 : 0.5;
    } catch (e) {
      return 0.5;
    }
  }

  const WHITE_INK = "#F7F3EA";
  const DARK_INK = "#1A1611";

  /* 화보 위쪽에는 문구를 두지 않습니다. 사진이 위를 그대로 채우고,
     아래쪽 두 줄(큰 필기체 · 작은 이탤릭 세리프)만 사용자가 고칠 수 있습니다. */
  function drawBottomLine1(ctx, text, W, centerY, isStory, color) {
    if (hasHangul(text)) {
      drawTracked(ctx, clampText(ctx, text, W - 200), W / 2, centerY + (isStory ? 16 : 14), {
        size: isStory ? 46 : 42, weight: 300, family: KR_SERIF, spacing: 3.4,
        color, align: "center", maxW: W - 200
      });
      return;
    }
    let s = isStory ? 92 : 80;
    setFont(ctx, 400, s, SCRIPT);
    while (s > 30 && ctx.measureText(text).width > W - 220) {
      s -= 2;
      setFont(ctx, 400, s, SCRIPT);
    }
    const str = clampText(ctx, text, W - 220);
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    const m = ctx.measureText(str);
    const asc = m.actualBoundingBoxAscent || s * 0.72;
    const desc = m.actualBoundingBoxDescent || s * 0.3;
    ctx.fillText(str, W / 2, centerY + (asc - desc) / 2);
    ctx.textAlign = "left";
  }

  function drawBottomLine2(ctx, text, W, y, isStory, color) {
    const kr = hasHangul(text);
    drawTracked(ctx, clampText(ctx, text, W - 200), W / 2, y, {
      size: isStory ? SLOGAN_SIZE + 1 : SLOGAN_SIZE, weight: kr ? 300 : 500,
      family: kr ? KR_SERIF : SERIF, style: kr ? "" : "italic",
      spacing: kr ? 3.2 : SLOGAN_TRACK, color, align: "center", maxW: W - 200
    });
  }

  function drawOverlayText(ctx, W, H, size) {
    const isStory = H > 1500;

    /* 코디 룩북 — 사진 위에 워드마크·문구·아래쪽 페이드를 하나도 얹지 않습니다.
       순수 풀블리드(full-bleed) 화보 사진 그대로 화면에 보이고 그대로 저장됩니다.
       (2026-12-06 지선님 지시 — "아래 로고는 안 들어가도 되고") */
    if (isLookbook()) return size;

    const line1 = fixBrandSpelling(String(settings.title || "").trim());
    const line2 = String(settings.subtitle || "").trim();
    if (!line1 && !line2) return size;

    /* ---- 아래쪽: 두 줄 문구 (제품 화보 전용) ---- */
    const bottomH = Math.round(H * 0.16);
    const lumBottom = regionLuminance(ctx, W * 0.08, H - bottomH, W * 0.84, bottomH * 0.92);
    const light = lumBottom < 0.46;
    const ink = light ? WHITE_INK : DARK_INK;
    const soft = light ? "rgba(247,243,234,0.86)" : "rgba(26,22,17,0.72)";

    if (light && lumBottom > 0.30) {
      const scrim = ctx.createLinearGradient(0, H - bottomH * 1.9, 0, H);
      scrim.addColorStop(0, "rgba(0,0,0,0)");
      scrim.addColorStop(1, "rgba(0,0,0,0.34)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, H - bottomH * 1.9, W, bottomH * 1.9);
    } else if (!light && lumBottom < 0.62) {
      const scrim = ctx.createLinearGradient(0, H - bottomH * 1.7, 0, H);
      scrim.addColorStop(0, "rgba(255,255,255,0)");
      scrim.addColorStop(1, "rgba(255,255,255,0.26)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, H - bottomH * 1.7, W, bottomH * 1.7);
    }

    const ruleY = H - (isStory ? 312 : 264);
    const line1Y = H - (isStory ? 226 : 184);
    const line2Y = H - (isStory ? 138 : 106);

    ctx.fillStyle = light ? "rgba(227,199,149,0.72)" : "rgba(150,118,63,0.62)";
    ctx.fillRect(W / 2 - (isStory ? 40 : 34), ruleY, isStory ? 80 : 68, 1.4);

    if (line1) drawBottomLine1(ctx, line1, W, line1Y, isStory, ink);
    if (line2) drawBottomLine2(ctx, line2, W, line1 ? line2Y : line1Y + (isStory ? 34 : 28), isStory, soft);
    return size;
  }

  function drawPlaceholder(canvas, size) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = size.w;
    const H = size.h;
    const isStory = H > 1500;
    const lookbook = isLookbook();
    const mood = moodOf(settings.mood);
    const pal = mood.pal;

    ctx.clearRect(0, 0, W, H);
    drawBackdrop(ctx, pal, W, H);

    /* 얇은 프레임 */
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(isStory ? 38 : 40, isStory ? 38 : 40, W - (isStory ? 76 : 80), H - (isStory ? 76 : 80));

    const title = fixBrandSpelling(String(settings.title || "").trim());
    const sub = String(settings.subtitle || "").trim();

    /* 가운데 — 아직 화보가 없다는 조용한 안내 */
    const midY = H * (isStory ? 0.47 : 0.46);
    ctx.fillStyle = pal.line;
    ctx.fillRect(W / 2 - 28, midY - 64, 56, 1.2);

    setFont(ctx, 300, isStory ? 42 : 40, KR_SERIF);
    ctx.fillStyle = pal.ink;
    ctx.textAlign = "center";
    ctx.fillText(lookbook ? "아직 룩북이 없습니다" : "아직 화보가 없습니다", W / 2, midY + 6);

    setFont(ctx, 300, isStory ? 26 : 25, KR_SERIF);
    ctx.fillStyle = pal.sub;
    ctx.fillText(lookbook ? "위에서 톤과 상황을 고르고" : "아래에서 무드와 제품을 고르고", W / 2, midY + (isStory ? 60 : 54));
    ctx.fillText(lookbook ? "AI 룩북을 만들어 보세요" : "AI 화보를 만들어 보세요", W / 2, midY + (isStory ? 96 : 86));
    ctx.textAlign = "left";

    const picked = selectedItems();
    const caption = (picked.length ? picked.length + "점의 제품" : (lookbook ? "제품 1~4점" : "제품 2~5점")) +
      " · " + (lookbook ? occasionOf(settings.occasion).name : mood.name);
    drawTracked(ctx, caption, W / 2, midY + (isStory ? 158 : 140), {
      size: isStory ? 18 : 17, weight: 400, family: KR_SERIF, spacing: 3.2, color: pal.gold, align: "center", maxW: W - 240
    });

    /* 코디 룩북 — 아래 로고·문구 없이 사진 그대로 저장된다는 한 줄 안내만. */
    if (lookbook) {
      drawTracked(ctx, "글자·로고 없이 사진 그대로 저장", W / 2, midY + (isStory ? 200 : 180), {
        size: isStory ? 16 : 15, weight: 400, family: KR_SERIF, spacing: 2.4, color: pal.sub, align: "center", maxW: W - 240
      });
      return;
    }

    /* 아래 — 실제 화보와 같은 자리의 두 줄 문구 (제품 화보 전용) */
    const ruleY = H - (isStory ? 312 : 264);
    const line1Y = H - (isStory ? 226 : 184);
    const line2Y = H - (isStory ? 138 : 106);
    if (title || sub) {
      ctx.fillStyle = pal.line;
      ctx.fillRect(W / 2 - (isStory ? 40 : 34), ruleY, isStory ? 80 : 68, 1.4);
      if (title) drawBottomLine1(ctx, title, W, line1Y, isStory, pal.ink);
      if (sub) drawBottomLine2(ctx, sub, W, title ? line2Y : line1Y + (isStory ? 34 : 28), isStory, pal.sub);
    }
  }

  /* 예시 화보(samples/)를 불러오지 못했을 때 — 무드 색으로 단순한 안내 화면. */
  function drawVipFallback(ctx, size) {
    const W = size.w;
    const H = size.h;
    const isStory = H > 1500;
    const pal = moodOf(settings.mood).pal;
    ctx.clearRect(0, 0, W, H);
    drawBackdrop(ctx, pal, W, H);
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(isStory ? 38 : 40, isStory ? 38 : 40, W - (isStory ? 76 : 80), H - (isStory ? 76 : 80));

    drawTracked(ctx, "VIP", W / 2, H * 0.46, {
      size: isStory ? 16 : 15, weight: 600, spacing: 8, color: pal.gold, align: "center"
    });

    setFont(ctx, 400, isStory ? 92 : 80, SCRIPT);
    ctx.fillStyle = pal.ink;
    ctx.textAlign = "center";
    ctx.fillText("Worthique", W / 2, H * 0.52);
    ctx.textAlign = "left";
  }

  async function renderStage() {
    if (!ui.canvas) return;
    /* 코디 룩북 — AI 캔버스가 없는 무료 스트릿 룩북 화면입니다. */
    if (isLookbook()) { syncPinLink(); return; }
    const seq = ++ui.renderSeq;
    const size = SIZES[settings.ratio] || SIZES.feed;
    const vip = !isAdmin();

    if (ui.canvas.width !== size.w || ui.canvas.height !== size.h) {
      ui.canvas.width = size.w;
      ui.canvas.height = size.h;
    }

    /* 일반 사용자 — 고른 무드의 예시 화보를 먼저 읽어 둡니다. */
    let sampleImg = null;
    if (vip) {
      sampleImg = await loadImage(sampleSrc(settings.mood));
      if (seq !== ui.renderSeq) return;
    }

    const paint = () => {
      const ctx = ui.canvas.getContext("2d");
      if (vip) {
        ctx.clearRect(0, 0, size.w, size.h);
        if (sampleImg) drawCover(ctx, sampleImg, size.w, size.h);
        else drawVipFallback(ctx, size);
        return;
      }
      const gen = ui.generated;
      const sameLook = gen && gen.mode === settings.mode &&
        (settings.mode === "lookbook" || gen.mood === settings.mood) &&
        gen.ratio === settings.ratio;
      if (gen && gen.img && sameLook) {
        ctx.clearRect(0, 0, size.w, size.h);
        drawCover(ctx, gen.img, size.w, size.h);
        drawOverlayText(ctx, size.w, size.h, size);
      } else {
        drawPlaceholder(ui.canvas, size);
      }
    };

    paint();                 // 폰트를 기다리지 않고 먼저 그립니다
    await ensureFonts();
    if (seq !== ui.renderSeq) return;
    paint();                 // 필기체·한글 세리프가 준비되면 다시 그립니다

    if (ui.el.spec) {
      ui.el.spec.textContent = size.spec + " · " +
        (isLookbook() ? occasionOf(settings.occasion).name + " 룩북" : moodOf(settings.mood).name);
    }
    syncPinLink();
    const hasGen = !!(ui.generated && ui.generated.img);
    if (ui.el.stageHint) {
      ui.el.stageHint.hidden = vip || hasGen;
      ui.el.stageHint.textContent = "생성하면 이 크기 그대로 저장돼요";
    }
    if (ui.el.retry) ui.el.retry.hidden = vip || !hasGen || remaining() <= 0;
    if (ui.el.stage) ui.el.stage.classList.toggle("is-story", settings.ratio === "story");
    syncActionButtons();
  }

  function renderSoon() {
    clearTimeout(renderSoon._t);
    renderSoon._t = setTimeout(renderStage, 60);
  }

  /* ============================================================ 선택 계산 */
  /* 담은 제품 목록 — 제품 화보(order)와 코디 룩북(lookOrder)은 따로 기억합니다. */
  function activeOrder() {
    const key = isLookbook() ? "lookOrder" : "order";
    if (!Array.isArray(settings[key])) settings[key] = [];
    return settings[key];
  }

  function selectedItems() {
    return activeOrder().map(findItem).filter(Boolean).slice(0, itemRange().max);
  }

  function syncSelection() {
    const all = vaultItems();
    const key = isLookbook() ? "lookOrder" : "order";
    if (!Array.isArray(settings[key])) {
      if (!all.length) { settings[key] = []; return false; }
      settings[key] = isLookbook() ? [] : all.slice(0, 3).map((it) => it.id);
      saveSettings();
      return true;
    }
    const known = new Set(all.map((it) => it.id));
    const before = settings[key].length;
    settings[key] = settings[key].filter((id) => known.has(id));
    if (settings[key].length > itemRange().max) settings[key] = settings[key].slice(0, itemRange().max);
    return settings[key].length !== before;
  }

  /* =============================================================== UI 구축 */
  const MARKUP = `
  <div class="sr-backdrop sr-tab-root" id="showroomModal">
    <div class="sr-sheet sr-sheet-tab" role="region" aria-label="AI 잡지 화보 쇼룸">
      <div class="sr-head">
        <div class="sr-head-l">
          <div class="sr-eyebrow">AI Magazine · My Private Gallery</div>
          <h3 class="sr-head-title">AI 잡지 화보</h3>
        </div>
      </div>

      <section class="sr-sec sr-sec-mode" id="srSecMode">
        <div class="sr-sec-head">
          <span class="sr-sec-title">화보 종류</span>
          <span class="sr-sec-sub" id="srModeSub">제품만 담은 플랫레이</span>
        </div>
        <div class="sr-mode-tabs" id="srModes" role="tablist" aria-label="화보 종류">
          ${MODES.map((m) => `
            <button type="button" class="sr-mode-tab" data-mode="${m.id}" role="tab" aria-selected="false">
              <span class="sr-mode-name">${escHtml(m.name)}</span>
              <span class="sr-mode-desc">${escHtml(m.desc)}</span>
            </button>`).join("")}
        </div>
      </section>

      <div class="sr-stage" id="srStage">
        <div class="sr-stage-inner">
          <canvas id="srCanvas" width="1080" height="1350" aria-label="AI 화보 미리보기"></canvas>
          <div class="sr-busy" id="srBusy" hidden>
            <span class="sr-spinner" aria-hidden="true"></span>
            <span class="sr-busy-text" id="srBusyText">화보를 만들고 있어요</span>
            <span class="sr-busy-sub">보통 10~20초 걸려요 · 창을 닫지 마세요</span>
          </div>
        </div>
        <div class="sr-stage-meta">
          <span class="sr-badge" id="srSpec">1080 × 1350</span>
          <span class="sr-vip-badge" id="srVipBadge" hidden>SAMPLE · VIP 전용</span>
          <button class="sr-retry" id="srRetry" type="button" hidden>다시 만들기</button>
          <span class="sr-stage-hint" id="srStageHint">생성하면 이 크기 그대로 저장돼요</span>
        </div>
      </div>

      <div class="sr-body" id="srBody">
        <section class="sr-vip-card" id="srVipCard" hidden>
          <div class="sr-vip-title">Worthique <em>VIP</em></div>
          <p class="sr-vip-text" id="srVipText">${VIP_CARD_TEXT}</p>
        </section>

        <section class="sr-sec" id="srSecMoods">
          <div class="sr-sec-head">
            <span class="sr-sec-title">화보 무드</span>
            <span class="sr-sec-sub">배경과 빛을 고릅니다</span>
          </div>
          <div class="sr-mood-grid" id="srMoods"></div>
        </section>

        <section class="sr-sec" id="srSecLooks" hidden>
          <div class="sr-sec-head">
            <span class="sr-sec-title">코디 톤</span>
            <span class="sr-sec-sub">의상 색감과 상황을 고릅니다</span>
          </div>

          <div class="sr-tone-block">
            <div class="sr-tone-label">상의 색감 톤</div>
            <div class="sr-tone-row" id="srTopTones"></div>
          </div>

          <div class="sr-tone-block">
            <div class="sr-tone-label">하의 색감 톤</div>
            <div class="sr-tone-row" id="srBottomTones"></div>
          </div>

          <div class="sr-tone-block">
            <div class="sr-tone-label">상황</div>
            <div class="sr-occ-row" id="srOccasions"></div>
          </div>
        </section>

        <section class="sr-sec sr-sec-free" id="srSecFree" hidden>
          <div class="sr-sec-head">
            <span class="sr-sec-title">추천 스트릿 룩북 <em id="srFreeCount">(9)</em></span>
            <span class="sr-sec-sub">무료 · 앱에서 바로</span>
          </div>
          <p class="sr-free-tags" id="srFreeTags"></p>
          <div class="sr-free-grid" id="srFreeGrid" data-no-swipe></div>
          <p class="sr-free-desc">마음에 드는 사진을 탭하면 크게 볼 수 있어요.</p>
        </section>

        <section class="sr-sec" id="srSecSizes">
          <div class="sr-sec-head"><span class="sr-sec-title">규격</span></div>
          <div class="sr-seg" id="srSizes"></div>
        </section>

        <section class="sr-sec" id="srSecItems">
          <div class="sr-sec-head">
            <span class="sr-sec-title"><span id="srItemsTitle">담을 제품</span> <em id="srCount">0 / 5</em></span>
            <span class="sr-sec-sub" id="srItemSub">2~5점</span>
          </div>
          <div class="sr-item-grid" id="srItems"></div>
          <div class="sr-note" id="srNote" hidden></div>
          <div class="sr-empty" id="srNoItems" hidden>보석함에 등록된 제품이 없어요.<br />먼저 제품을 등록하면 화보에 담을 수 있습니다.</div>
        </section>

        <section class="sr-sec sr-sec-pin" id="srSecPin" hidden>
          <div class="sr-sec-head">
            <span class="sr-sec-title">코디 레퍼런스</span>
            <span class="sr-sec-sub">무료 · 새 탭</span>
          </div>
          <a class="sr-pin" id="srPin" href="https://www.google.com/search?tbm=isch" target="_blank" rel="noopener noreferrer">
            <span class="sr-pin-ico" aria-hidden="true">🔍</span>
            <span class="sr-pin-text">구글에서 이 코디 찾아보기</span>
            <span class="sr-pin-ext" aria-hidden="true">↗</span>
          </a>
          <p class="sr-pin-desc">로그인 없이 코디 사진을 바로 볼 수 있어요.</p>
          <p class="sr-pin-hint" id="srPinHint"></p>
        </section>

        <section class="sr-sec" id="srSecText">
          <div class="sr-sec-head">
            <span class="sr-sec-title">하단 문구</span>
            <span class="sr-sec-sub">화보 아래에 얹힙니다 · 비우면 빠져요</span>
          </div>
          <input class="form-input sr-input" id="srTitle" maxlength="30" placeholder="Worthique" autocomplete="off" />
          <input class="form-input sr-input sr-input-2" id="srSubtitle" maxlength="60" placeholder="Beyond Luxury, Into Assets." autocomplete="off" />
          <div class="sr-counter" id="srSubCount">0 / 60</div>
        </section>

        <p class="sr-privacy" id="srPrivacy">선택한 제품 사진은 화보를 만드는 순간에만 AI 서버로 전달되고, 저장되지 않습니다.<br />사진이 없는 제품은 브랜드와 이름만 전달해 AI가 묘사합니다 · 가격은 화보에 넣지 않습니다.</p>
      </div>

      <div class="sr-actions sr-actions-ai">
        <div class="sr-limit" id="srLimit">오늘 3/3회 남음</div>
        <div class="sr-btn-row">
          <button class="btn btn-outline sr-act" id="srSave" type="button" disabled>이미지 저장</button>
          <button class="btn btn-gold sr-act sr-act-main" id="srGen" type="button">화보 만들기</button>
          <button class="btn btn-gold sr-act sr-act-main" id="srShare" type="button" hidden>공유하기</button>
          <button class="btn btn-gold sr-act sr-act-vip" id="srVipBtn" type="button" hidden>${VIP_BUTTON_TEXT}</button>
        </div>
      </div>
    </div>
  </div>
  <div class="sr-fallback" id="srFallback" hidden>
    <img id="srFallbackImg" alt="저장할 화보 이미지" />
    <div class="sr-fallback-bar">
      <span>이미지를 길게 눌러 <b>사진에 저장</b>을 선택하세요.</span>
      <button class="btn btn-outline btn-sm" id="srFallbackClose" type="button">닫기</button>
    </div>
  </div>
  <div class="sr-lb" id="srLightbox" hidden role="dialog" aria-modal="true" aria-label="스트릿 룩북 크게 보기" data-no-swipe>
    <button class="sr-lb-x" id="srLbClose" type="button" aria-label="닫기">×</button>
    <figure class="sr-lb-fig">
      <img id="srLbImg" alt="" />
      <figcaption class="sr-lb-cap" id="srLbCap"></figcaption>
    </figure>
  </div>`;

  function build() {
    if (ui.built) return;
    const host = document.createElement("div");
    host.className = "sr-host";
    host.innerHTML = MARKUP;
    /* 쇼룸은 모달이 아니라 하단 `쇼룸` 탭 안에 상주합니다. */
    const mount = document.getElementById("srTabMount") || document.body;
    mount.appendChild(host);

    ui.el.root = host;
    ui.el.modal = host.querySelector("#showroomModal");
    ui.el.canvas = document.getElementById("srCanvas");
    ui.canvas = ui.el.canvas;
    ui.el.stage = document.getElementById("srStage");
    ui.el.actions = host.querySelector(".sr-actions");
    ui.el.busy = document.getElementById("srBusy");
    ui.el.busyText = document.getElementById("srBusyText");
    ui.el.spec = document.getElementById("srSpec");
    ui.el.stageHint = document.getElementById("srStageHint");
    ui.el.retry = document.getElementById("srRetry");
    ui.el.moods = document.getElementById("srMoods");
    ui.el.sizes = document.getElementById("srSizes");
    ui.el.items = document.getElementById("srItems");
    ui.el.note = document.getElementById("srNote");
    ui.el.noItems = document.getElementById("srNoItems");
    ui.el.count = document.getElementById("srCount");
    ui.el.title = document.getElementById("srTitle");
    ui.el.subtitle = document.getElementById("srSubtitle");
    ui.el.subCount = document.getElementById("srSubCount");
    ui.el.body = document.getElementById("srBody");
    ui.el.limit = document.getElementById("srLimit");
    ui.el.gen = document.getElementById("srGen");
    ui.el.save = document.getElementById("srSave");
    ui.el.share = document.getElementById("srShare");
    ui.el.vipCard = document.getElementById("srVipCard");
    ui.el.vipBadge = document.getElementById("srVipBadge");
    ui.el.vipBtn = document.getElementById("srVipBtn");
    ui.el.vipText = document.getElementById("srVipText");
    ui.el.secMode = document.getElementById("srSecMode");
    ui.el.modes = document.getElementById("srModes");
    ui.el.modeSub = document.getElementById("srModeSub");
    ui.el.secMoods = document.getElementById("srSecMoods");
    ui.el.looks = document.getElementById("srSecLooks");
    ui.el.topTones = document.getElementById("srTopTones");
    ui.el.bottomTones = document.getElementById("srBottomTones");
    ui.el.occasions = document.getElementById("srOccasions");
    ui.el.itemSub = document.getElementById("srItemSub");
    ui.el.secItems = document.getElementById("srSecItems");
    ui.el.secText = document.getElementById("srSecText");
    ui.el.secSizes = document.getElementById("srSecSizes");
    ui.el.itemsTitle = document.getElementById("srItemsTitle");
    ui.el.secPin = document.getElementById("srSecPin");
    ui.el.pin = document.getElementById("srPin");
    ui.el.pinHint = document.getElementById("srPinHint");
    ui.el.secFree = document.getElementById("srSecFree");
    ui.el.freeCount = document.getElementById("srFreeCount");
    ui.el.freeTags = document.getElementById("srFreeTags");
    ui.el.freeGrid = document.getElementById("srFreeGrid");
    ui.el.lightbox = document.getElementById("srLightbox");
    ui.el.lbImg = document.getElementById("srLbImg");
    ui.el.lbCap = document.getElementById("srLbCap");
    ui.el.lbClose = document.getElementById("srLbClose");
    ui.el.privacy = document.getElementById("srPrivacy");
    ui.el.fallback = document.getElementById("srFallback");
    ui.el.fallbackImg = document.getElementById("srFallbackImg");

    /* ---- 화보 종류 (제품 화보 ↔ 코디 룩북) */
    ui.el.modes.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mode]");
      if (!btn) return;
      if (settings.mode === btn.dataset.mode) return;
      settings.mode = btn.dataset.mode;
      saveSettings();
      clearGenerated(isLookbook()
        ? "코디 룩북으로 바뀌었어요. 톤과 상황을 고른 뒤 만들어 보세요."
        : "제품 화보로 바뀌었어요. 무드와 제품을 고른 뒤 만들어 보세요.");
      closeLightbox();
      paintChips();
      syncModeSections();
      renderItemList();
      renderSoon();
    });

    /* ---- 코디 톤 — 색감 칩과 상황 */
    ui.el.topTones.innerHTML = TOP_TONES.map((t) => `
      <button type="button" class="sr-chip sr-chip-tone" data-top="${t.id}" aria-pressed="false">
        <span class="sr-chip-sw" style="--sw:${t.chip};--sw-ring:${t.ring}" aria-hidden="true"></span>
        <span class="sr-chip-text">${escHtml(t.name)}</span>
      </button>`).join("");
    ui.el.bottomTones.innerHTML = BOTTOM_TONES.map((t) => `
      <button type="button" class="sr-chip sr-chip-tone" data-bottom="${t.id}" aria-pressed="false">
        <span class="sr-chip-sw" style="--sw:${t.chip};--sw-ring:${t.ring}" aria-hidden="true"></span>
        <span class="sr-chip-text">${escHtml(t.name)}</span>
      </button>`).join("");
    ui.el.occasions.innerHTML = OCCASIONS.map((o) => `
      <button type="button" class="sr-chip sr-chip-occ" data-occasion="${o.id}" aria-pressed="false">
        <span class="sr-chip-text">${escHtml(o.name)}</span>
        <span class="sr-chip-en">${escHtml(o.en)}</span>
      </button>`).join("");

    ui.el.topTones.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-top]");
      if (!btn || settings.topTone === btn.dataset.top) return;
      settings.topTone = btn.dataset.top;
      saveSettings();
      afterLookChange("상의 톤을 바꿨어요. 새 톤으로 룩북을 만들어 보세요.");
    });
    ui.el.bottomTones.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-bottom]");
      if (!btn || settings.bottomTone === btn.dataset.bottom) return;
      settings.bottomTone = btn.dataset.bottom;
      saveSettings();
      afterLookChange("하의 톤을 바꿨어요. 새 톤으로 룩북을 만들어 보세요.");
    });
    ui.el.occasions.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-occasion]");
      if (!btn || settings.occasion === btn.dataset.occasion) return;
      settings.occasion = btn.dataset.occasion;
      saveSettings();
      afterLookChange("상황을 바꿨어요. 새 상황으로 룩북을 만들어 보세요.");
    });

    /* ---- 무료 룩북 — 탭하면 크게 보기 */
    ui.el.freeGrid.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-lb]");
      if (btn) openLightbox(btn.dataset.lb);
    });
    ui.el.lightbox.addEventListener("click", (e) => {
      if (e.target === ui.el.lightbox || e.target === ui.el.lbClose) closeLightbox();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && ui.el.lightbox && !ui.el.lightbox.hidden) closeLightbox();
    });

    /* ---- 무드 */
    ui.el.moods.innerHTML = MOODS.map((m) => `
      <button type="button" class="sr-mood" data-mood="${m.id}" aria-pressed="false">
        <span class="sr-mood-sw sr-mood-${m.id}" aria-hidden="true"></span>
        <span class="sr-mood-name">${escHtml(m.name)}</span>
        <span class="sr-mood-en">${escHtml(m.en)}</span>
        <span class="sr-mood-tip">${escHtml(m.tip)}</span>
      </button>`).join("");
    ui.el.moods.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mood]");
      if (!btn) return;
      if (settings.mood === btn.dataset.mood) return;
      settings.mood = btn.dataset.mood;
      saveSettings();
      clearGenerated("무드를 바꿨어요. 새 무드로 화보를 만들어 보세요.");
      paintChips();
      renderSoon();
    });

    /* ---- 규격 */
    ui.el.sizes.innerHTML = Object.keys(SIZES).map((k) => `
      <button type="button" class="sr-size" data-size="${k}" aria-pressed="false">
        <span class="sr-size-name">${SIZES[k].label}</span>
        <span class="sr-size-spec">${SIZES[k].spec}</span>
      </button>`).join("");
    ui.el.sizes.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-size]");
      if (!btn) return;
      if (settings.ratio === btn.dataset.size) return;
      settings.ratio = btn.dataset.size;
      saveSettings();
      clearGenerated("규격을 바꿨어요. 새 규격으로 화보를 만들어 보세요.");
      paintChips();
      renderItemList();
      renderSoon();
    });

    /* ---- 컬렉션 글 */
    ui.el.title.addEventListener("input", () => {
      settings.title = ui.el.title.value.slice(0, 30);
      saveSettings();
      renderSoon();
    });
    /* 포커스를 떠날 때 브랜드 이름 오타를 정리합니다 (타이핑 중에는 건드리지 않음) */
    ui.el.title.addEventListener("change", () => {
      const fixed = fixBrandSpelling(ui.el.title.value.slice(0, 30));
      if (fixed !== settings.title) {
        settings.title = fixed;
        ui.el.title.value = fixed;
        saveSettings();
        renderSoon();
      }
    });
    ui.el.subtitle.addEventListener("input", () => {
      settings.subtitle = ui.el.subtitle.value.slice(0, 60);
      ui.el.subCount.textContent = settings.subtitle.length + " / 60";
      saveSettings();
      renderSoon();
    });

    /* ---- 제품 선택 */
    ui.el.items.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-id]");
      if (!btn) return;
      const id = btn.dataset.id;
      const list = activeOrder();
      const idx = list.indexOf(id);
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        if (list.length >= itemRange().max) {
          toast((isLookbook() ? "코디에는 " : "화보에는 ") + itemRange().max + "점까지 담을 수 있어요.");
          return;
        }
        list.push(id);
      }
      saveSettings();
      renderItemList();
      renderSoon();
    });

    /* ---- 생성 · 저장 · 공유 */
    ui.el.gen.addEventListener("click", generate);
    ui.el.retry.addEventListener("click", generate);
    ui.el.save.addEventListener("click", saveToDevice);
    ui.el.share.addEventListener("click", shareImage);
    /* 일반 사용자 — VIP 안내만. 서버(generate-showroom)는 절대 부르지 않습니다. */
    ui.el.vipBtn.addEventListener("click", showVipNotice);
    document.getElementById("srFallbackClose").addEventListener("click", closeFallback);

    ui.built = true;
  }

  function paintChips() {
    if (!ui.el.moods) return;
    ui.el.modes.querySelectorAll("[data-mode]").forEach((b) => {
      const on = b.dataset.mode === settings.mode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    ui.el.moods.querySelectorAll("[data-mood]").forEach((b) => {
      const on = b.dataset.mood === settings.mood;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    ui.el.sizes.querySelectorAll("[data-size]").forEach((b) => {
      const on = b.dataset.size === settings.ratio;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    ui.el.topTones.querySelectorAll("[data-top]").forEach((b) => {
      const on = b.dataset.top === settings.topTone;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    ui.el.bottomTones.querySelectorAll("[data-bottom]").forEach((b) => {
      const on = b.dataset.bottom === settings.bottomTone;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    ui.el.occasions.querySelectorAll("[data-occasion]").forEach((b) => {
      const on = b.dataset.occasion === settings.occasion;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  /* 화보 종류에 따라 보이는 설정을 바꿉니다.
     · 제품 화보 — 무드 / 코디 룩북 — 코디 톤·상황 (무드는 숨김)
     · 일반 사용자(VIP)에게는 설정을 숨기고 예시만 */
  function syncModeSections() {
    if (!ui.el.secMoods) return;
    const vip = !isAdmin();
    const lookbook = isLookbook();

    /* `코디 룩북` — AI 생성 없이 무료 스트릿 룩북만. 미리보기 캔버스·생성 버튼·
       VIP 잠금 카드/배지·규격은 모두 숨깁니다. */
    if (ui.el.stage) ui.el.stage.hidden = lookbook;
    if (ui.el.actions) ui.el.actions.hidden = lookbook;
    if (ui.el.vipCard) ui.el.vipCard.hidden = !vip || lookbook;
    if (ui.el.vipBadge) ui.el.vipBadge.hidden = !vip || lookbook;

    ui.el.secMoods.hidden = lookbook;
    /* 코디 톤·상황은 무료 스트릿 룩북을 고르는 기준 — 누구나 고를 수 있습니다. */
    ui.el.looks.hidden = !lookbook;
    if (ui.el.secPin) ui.el.secPin.hidden = !lookbook;
    if (ui.el.secSizes) ui.el.secSizes.hidden = lookbook;
    /* 제품 고르기 — 코디 룩북에서는 선택(브랜드가 검색어에 들어감) */
    if (ui.el.secItems) ui.el.secItems.hidden = vip && !lookbook;
    /* 하단 문구·사진 안내는 `제품 화보`(관리자)에서만. */
    ui.el.secText.hidden = vip || lookbook;
    if (ui.el.privacy) ui.el.privacy.hidden = vip || lookbook;

    ui.el.modeSub.textContent = lookbook ? "무료 스트릿 룩북 9장" : "제품만 담은 플랫레이";
    if (ui.el.vipText) ui.el.vipText.textContent = VIP_CARD_TEXT;
    if (ui.el.itemsTitle) ui.el.itemsTitle.textContent = lookbook ? "코디에 담을 제품" : "담을 제품";
    if (ui.el.itemSub) {
      ui.el.itemSub.textContent = lookbook ? "선택 · 0~2점" : "2~5점";
    }

    renderFree();
    syncPinLink();
  }

  function paintLimit() {
    if (!ui.el.limit) return;
    ui.el.limit.textContent = limitText();
    ui.el.limit.classList.toggle("sr-limit-zero", remaining() <= 0);
    syncActionButtons();
  }

  /* 일반 사용자 화면 — VIP 안내 카드·배지를 켜고, 실제 생성과 무관한
     설정(제품 고르기·컬렉션 글·사진 안내)은 감춥니다. 관리자는 그대로. */
  function applyVipChrome() {
    if (!ui.el.modal) return;
    const vip = !isAdmin();
    ui.el.modal.classList.toggle("is-vip", vip);
    if (ui.el.vipCard) ui.el.vipCard.hidden = !vip;
    if (ui.el.secItems) ui.el.secItems.hidden = vip;
    if (ui.el.privacy) ui.el.privacy.hidden = vip;
    syncModeSections();
    syncActionButtons();
  }

  function showVipNotice() {
    toast(VIP_NOTICE);
  }

  function syncActionButtons() {
    if (!ui.el.gen) return;
    if (isLookbook()) {          // 무료 룩북 화면에는 생성·저장·공유가 없습니다
      ui.el.gen.hidden = true;
      ui.el.save.hidden = true;
      ui.el.share.hidden = true;
      if (ui.el.vipBtn) ui.el.vipBtn.hidden = true;
      if (ui.el.retry) ui.el.retry.hidden = true;
      return;
    }
    const vip = !isAdmin();
    if (ui.el.vipBadge) ui.el.vipBadge.hidden = !vip;
    if (ui.el.vipBtn) ui.el.vipBtn.hidden = !vip;
    if (ui.el.limit) ui.el.limit.hidden = vip;
    if (vip) {
      /* 일반 사용자 — 저장·공유·생성 대신 VIP 멤버십 안내 한 개만. */
      ui.el.gen.hidden = true;
      ui.el.save.hidden = true;
      ui.el.share.hidden = true;
      if (ui.el.retry) ui.el.retry.hidden = true;
      return;
    }
    const hasImage = !!(ui.generated && ui.generated.img);
    const left = remaining();
    const range = itemRange();
    const lookbook = isLookbook();
    ui.el.gen.hidden = hasImage;
    ui.el.save.hidden = false;
    ui.el.share.hidden = !hasImage;
    ui.el.save.disabled = !hasImage;
    ui.el.gen.disabled = ui.busy || left <= 0 || selectedItems().length < range.min;
    if (ui.el.retry) ui.el.retry.hidden = !hasImage || left <= 0;
    if (left <= 0) ui.el.gen.textContent = "오늘 횟수를 다 썼어요";
    else if (selectedItems().length < range.min) {
      ui.el.gen.textContent = range.min === 1 ? "제품을 1점 골라 주세요" : range.min + "점 이상 골라 주세요";
    } else ui.el.gen.textContent = lookbook ? "룩북 만들기" : "화보 만들기";
    ui.el.save.textContent = "이미지 저장";
    if (!hasImage) ui.el.save.classList.add("is-idle");
    else ui.el.save.classList.remove("is-idle");
  }

  /* ============================================================ 제품 목록 */
  function thumbUrl(it) {
    const url = photoUrlFor(it);
    return url || "";
  }

  /* 사진이 등록되지 않은 제품(텍스트·정가 검색으로만 등록)은
     보석함과 같은 안내 배지로 표시하고, 화보에서는 AI가 이름으로 묘사합니다. */
  function noPhotoBadgeHtml() {
    return `<span class="sr-item-mono sr-item-aiphoto" aria-label="사진 없음 — AI가 묘사">` +
      `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l1.75 4.9 4.9 1.75-4.9 1.75L12 16.5l-1.75-4.9L5.35 9.85l4.9-1.75z"/><path d="M18.4 15.2l.85 2.35 2.35.85-2.35.85-.85 2.35-.85-2.35-2.35-.85 2.35-.85z"/></svg>` +
      `<em>AI 묘사</em></span>`;
  }

  function renderItemList() {
    if (!ui.el.items) return;
    const all = vaultItems();
    const maxItems = itemRange().max;
    if (!Array.isArray(activeOrder())) activeOrder();
    const list = activeOrder();
    const chosen = list.filter((id) => all.some((it) => it.id === id)).slice(0, maxItems);
    list.length = 0;
    chosen.forEach((id) => list.push(id));

    ui.el.count.textContent = chosen.length + " / " + maxItems;

    ui.el.items.innerHTML = all.map((it) => {
      const idx = chosen.indexOf(it.id);
      const on = idx >= 0;
      const url = thumbUrl(it);
      const photo = url
        ? `<img src="${escHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
        : noPhotoBadgeHtml();
      return `
        <button type="button" class="sr-item${on ? " active" : ""}" data-id="${escHtml(it.id)}" aria-pressed="${on ? "true" : "false"}">
          <span class="sr-item-photo">${photo}${on ? `<span class="sr-item-no">${idx + 1}</span>` : ""}</span>
          <span class="sr-item-brand">${escHtml(brandText(it.brand))}</span>
          <span class="sr-item-name">${escHtml(it.name || "")}</span>
        </button>`;
    }).join("");

    ui.el.noItems.hidden = all.length > 0;
    if (all.length === 0 && ui.el.noItems) {
      ui.el.noItems.innerHTML = isLookbook()
        ? "보석함에 등록된 제품이 없어요.<br />제품을 등록하면 브랜드가 코디 검색어에 들어가요."
        : "보석함에 등록된 제품이 없어요.<br />먼저 제품을 등록하면 화보에 담을 수 있습니다.";
    }

    /* 담은 제품 중 사진이 없는 것이 있으면, 화보에서 어떻게 그려지는지 한 줄로 알립니다. */
    if (ui.el.note && isLookbook()) {
      ui.el.note.hidden = true;
      ui.el.note.textContent = "";
    } else if (ui.el.note) {
      const noPhoto = chosen.filter((id) => {
        const it = all.find((x) => x.id === id);
        return it && !thumbUrl(it);
      }).length;
      if (noPhoto > 0) {
        ui.el.note.hidden = false;
        ui.el.note.textContent = noPhoto === chosen.length
          ? "사진 없이 담은 제품은 브랜드와 이름으로 AI가 묘사해 그려 넣어요."
          : "사진이 없는 " + noPhoto + "점은 브랜드와 이름으로 AI가 묘사해 그려 넣어요.";
      } else {
        ui.el.note.hidden = true;
        ui.el.note.textContent = "";
      }
    }

    syncActionButtons();
  }

  function clearGenerated(message) {
    if (!ui.generated) return;
    ui.generated = null;
    if (message) toast(message);
    renderSoon();
  }

  /* 코디 톤·상황을 바꿨을 때 — 관리자는 기존 AI 룩북을 비우고,
     모두의 무료 룩북 9장과 구글 레퍼런스를 바로 다시 그립니다. */
  function afterLookChange(message) {
    if (isAdmin()) clearGenerated(message);
    paintChips();
    syncPinLink();
    renderFree();
    renderSoon();          // 규격·상황 안내 글자도 바로 맞춥니다
  }

  /* ============================================================== 생성 */
  const STEPS_FLATLAY = ["배경을 고르는 중", "제품을 놓는 중", "빛을 다듬는 중", "마지막 손질 중"];
  const STEPS_LOOKBOOK = ["의상을 고르는 중", "제품을 착용시키는 중", "빛을 다듬는 중", "마지막 손질 중"];

  function startBusy() {
    const steps = isLookbook() ? STEPS_LOOKBOOK : STEPS_FLATLAY;
    ui.busy = true;
    ui.stepIndex = 0;
    ui.el.busy.hidden = false;
    ui.el.busyText.textContent = steps[0];
    ui.el.stage.classList.add("is-busy");
    ui.el.body.classList.add("is-busy");
    clearInterval(ui.stepTimer);
    ui.stepTimer = setInterval(() => {
      ui.stepIndex = Math.min(steps.length - 1, ui.stepIndex + 1);
      ui.el.busyText.textContent = steps[ui.stepIndex];
    }, 3800);
    syncActionButtons();
  }

  function stopBusy() {
    ui.busy = false;
    clearInterval(ui.stepTimer);
    ui.stepTimer = null;
    ui.el.busy.hidden = true;
    ui.el.stage.classList.remove("is-busy");
    ui.el.body.classList.remove("is-busy");
    syncActionButtons();
  }

  async function generate() {
    if (ui.busy) return;
    if (isLookbook()) return;          // 코디 룩북은 AI 생성 없이 무료 룩북으로
    if (!isAdmin()) { showVipNotice(); return; }
    const picked = selectedItems();
    const range = itemRange();
    const lookbook = isLookbook();
    if (picked.length < range.min) {
      toast(lookbook ? "룩북에는 제품을 1점 이상 담아 주세요." : "화보에는 제품을 2점 이상 담아 주세요.");
      return;
    }
    if (picked.length > range.max) {
      toast((lookbook ? "룩북에는 " : "화보에는 ") + range.max + "점까지 담을 수 있어요.");
      return;
    }
    if (remaining() <= 0) {
      toast("오늘 만들 수 있는 화보를 모두 만들었어요. 내일 다시 만들 수 있어요.");
      return;
    }
    if (!ENDPOINT || !/^https?:\/\//.test(ENDPOINT)) {
      toast("AI 화보 서버 주소를 찾지 못했어요.");
      return;
    }
    const token = accessToken();
    if (!token) {
      toast("로그인이 만료됐어요. 앱을 다시 열고 로그인해 주세요.");
      return;
    }

    startBusy();
    try {
      /* 1) 제품 사진을 서버로 보낼 형태로.
            사진이 없는 제품은 사진 없이 브랜드·이름만 보냅니다.
            서버가 그 제품의 실제 모습을 알고 그려 넣습니다. */
      const items = [];
      let noPhoto = 0;
      for (let i = 0; i < picked.length; i++) {
        const it = picked[i];
        const image = await itemImageFor(it);
        const entry = { brand: brandText(it.brand), name: String(it.name || "").trim() };
        if (image) entry.image = image;
        else noPhoto++;
        if (!entry.name && !entry.brand && !image) {
          toast("이름도 사진도 없는 제품이 있어 화보에 담을 수 없어요.");
          return;
        }
        items.push(entry);
      }
      if (!items.length) return;

      /* 2) 서버 요청 — 제품 화보는 mood, 코디 룩북은 톤·상황을 함께 */
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      const body = {
        mode: settings.mode,
        items,
        ratio: settings.ratio,
        title: settings.title,
        subtitle: settings.subtitle
      };
      if (lookbook) {
        body.topTone = settings.topTone;
        body.bottomTone = settings.bottomTone;
        body.occasion = settings.occasion;
      } else {
        body.mood = settings.mood;
      }
      let res;
      try {
        const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token };
        if (ANON_KEY) headers.apikey = ANON_KEY;
        res = await fetch(ENDPOINT, {
          method: "POST",
          headers,
          signal: controller.signal,
          body: JSON.stringify(body)
        });
      } finally {
        clearTimeout(timer);
      }

      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }

      if (res.status === 401 || res.status === 403) {
        toast("로그인이 만료됐어요. 앱을 다시 열고 로그인해 주세요.");
        return;
      }
      if (res.status === 404) {
        toast("AI 화보 서버가 아직 준비되지 않았어요. 조금 뒤 다시 시도해 주세요.");
        return;
      }
      if (res.status === 429) {
        toast((data && data.error) || "요청이 잠시 몰렸어요. 1분 뒤 다시 시도해 주세요.");
        return;
      }
      if (!res.ok || !data || !data.ok || !data.image) {
        toast((data && data.error) || "화보를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.");
        return;
      }

      /* 3) 결과 이미지 */
      const img = await loadImage(data.image);
      if (!img) {
        toast("화보 이미지를 불러오지 못했어요. 다시 시도해 주세요.");
        return;
      }
      ui.generated = {
        img, dataUrl: data.image, mode: settings.mode, mood: settings.mood,
        ratio: settings.ratio, model: data.model || ""
      };
      spendOne();
      await renderStage();
      toast(noPhoto > 0
        ? (lookbook ? "AI 룩북이 완성됐어요" : "AI 화보가 완성됐어요") + " · 사진 없는 " + noPhoto + "점은 AI가 묘사했어요."
        : (lookbook ? "AI 룩북이 완성됐어요" : "AI 화보가 완성됐어요") + " · 다시 만들 수 있어요.");
      try { ui.el.body.scrollTop = 0; } catch (e) {}
      scrollToStage();
    } finally {
      stopBusy();
      paintLimit();
    }
  }

  /* 생성 결과는 위 미리보기에서 보입니다 — 탭에서는 미리보기로 올려 줍니다. */
  function scrollToStage() {
    if (!isVisible() || !ui.el.stage) return;
    const y = ui.el.stage.getBoundingClientRect().top + window.scrollY - 8;
    window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  }

  /* ============================================================ 저장 · 공유 */
  function canvasBlob() {
    return new Promise((resolve) => {
      try {
        ui.canvas.toBlob((b) => resolve(b), "image/png");
      } catch (e) {
        resolve(null);
      }
    });
  }

  function fileName() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return "worthique-ai-gallery-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".png";
  }

  function isNative() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  }

  function showFallback(blob) {
    const url = URL.createObjectURL(blob);
    ui.el.fallbackImg.src = url;
    ui.el.fallback.hidden = false;
    ui.el.fallback.dataset.url = url;
  }

  function closeFallback() {
    if (!ui.el.fallback) return;
    if (!ui.el.fallback.hidden && ui.el.fallback.dataset.url) {
      try { URL.revokeObjectURL(ui.el.fallback.dataset.url); } catch (e) {}
      ui.el.fallback.dataset.url = "";
      ui.el.fallbackImg.removeAttribute("src");
    }
    ui.el.fallback.hidden = true;
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 6000);
  }

  async function saveToDevice() {
    if (ui.busy) return;
    if (!ui.generated) {
      toast("먼저 화보를 만들어 주세요.");
      return;
    }
    ui.busy = true;
    try {
      await renderStage();
      const blob = await canvasBlob();
      if (!blob) {
        toast("이미지를 만들지 못했어요. 다시 시도해 주세요.");
        return;
      }
      if (isNative()) {
        showFallback(blob);
        return;
      }
      try {
        downloadBlob(blob, fileName());
        toast("이미지를 저장했어요 · " + SIZES[settings.ratio].spec + " PNG");
      } catch (e) {
        showFallback(blob);
      }
    } finally {
      ui.busy = false;
    }
  }

  async function shareImage() {
    if (ui.busy) return;
    if (!ui.generated) return;
    ui.busy = true;
    try {
      await renderStage();
      const blob = await canvasBlob();
      if (!blob) {
        toast("이미지를 만들지 못했어요. 다시 시도해 주세요.");
        return;
      }
      const name = fileName();
      const file = new File([blob], name, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: "Worthique — AI 잡지 화보",
            text: "Beyond Luxury, Into Assets."
          });
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return;
        }
      }
      if (isNative()) {
        showFallback(blob);
        return;
      }
      downloadBlob(blob, name);
      toast("이 브라우저에서는 공유가 안 되어 PNG로 저장했어요.");
    } finally {
      ui.busy = false;
    }
  }

  /* ================================================================ 탭 열기 */
  /* 하단 `쇼룸` 탭이 열릴 때마다 호출됩니다 (최초 1회에 탭 안으로 마운트). */
  function enter() {
    build();
    forgetStaleFailures();
    syncSelection();

    ui.el.title.value = settings.title = fixBrandSpelling(settings.title);
    saveSettings();
    ui.el.subtitle.value = settings.subtitle;
    ui.el.subCount.textContent = settings.subtitle.length + " / 60";

    paintChips();
    renderItemList();
    paintLimit();
    applyVipChrome();

    ui.el.body.scrollTop = 0;

    if (!isAdmin()) {
      /* 예시 화보를 미리 받아 두면 무드를 바꿀 때 바로 바뀝니다. */
      MOODS.forEach((m) => { loadImage(sampleSrc(m.id)); });
      recheckAdminSoon();
    }

    renderStage();
  }

  /* 예전 모달 진입점 호환 */
  const open = enter;

  /* 탭에는 닫기가 없습니다 — 저장 안내 오버레이만 정리합니다. */
  function close() {
    closeFallback();
  }

  /* ================================================================ 시작점 */
  loadSettings();
  build();

  window.WorthiqueShowroom = {
    open, enter, close, settings, render: renderStage, generate,
    get generated() { return ui.generated; },
    get busy() { return ui.busy; },
    get mode() { return settings.mode; },
    setMode(mode) {
      if (!MODES.some((m) => m.id === mode) || settings.mode === mode) return;
      settings.mode = mode;
      saveSettings();
      paintChips();
      syncModeSections();
      renderItemList();
      renderStage();
    },
    remaining, limitText
  };
})();
