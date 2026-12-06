/**
 * Worthique (워티크) — 코디 룩북
 * ---------------------------------------------------------------------------
 * 하단 `룩북` 탭(2번째). 내 보석함의 명품에 어울리는 스트릿 코디 9장을
 * 앱 안에서 무료로 보여 줍니다 — 서버 호출도, 로그인도, 비용도 0원.
 *
 *  화면 순서 (위 → 아래)
 *    1. 상의 색감 톤 · 하의 색감 톤 · 상황 칩
 *    2. 코디에 담을 제품 (0~2점) — 보석함 제품에서 고릅니다
 *    3. 추천 스트릿 룩북 (9) — 3×3, 탭하면 크게 보기
 *    4. 🔍 구글에서 이 코디 찾아보기 — 새 탭 (로그인 없이)
 *
 *  정렬 — 상의 톤(100) · 하의 톤(100) · 상황(60)에, 담은 제품의 아이템 종류와
 *  색(백·주얼리·워치·슈즈 …)을 더해 18장 중 9장을 골라 순서를 정합니다.
 *  제품을 고르면 그 제품에 어울리는 코디가 위로 올라옵니다.
 *
 *  사진은 AI로 미리 만들어 둔 저작권 걱정 없는 이미지(samples/lookbooks/)이고,
 *  화면에서는 순서만 바뀝니다. 외국인 스트릿 사진을 긁어오지 않습니다.
 *
 * app.js 를 고치지 않고 붙일 수 있게 따로 둔 파일입니다.
 */
(function () {
  "use strict";

  /* ================================================================ 설정 */
  const STORE_KEY = "worthique_lookbook_v1";
  const LEGACY_KEY = "worthique_showroom_ai_v1";   // 예전 쇼룸 — 톤·상황만 이어받습니다

  /* samples/ 는 이 스크립트와 같은 폴더 기준 — 앱이 어떤 경로에 올라가도 찾습니다. */
  const SCRIPT_DIR = (function () {
    try {
      const s = document.currentScript;
      if (s && s.src) return s.src.replace(/[^/]*$/, "");
    } catch (e) { /* 무시 */ }
    return "";
  })();

  const LOOK_DIR = "samples/lookbooks/";
  const SLOTS = 9;          // 3×3 으로 보여 줄 장수
  const MAX_ITEMS = 2;      // 코디에 담을 수 있는 제품 수
  const COLLAPSED_ITEMS = 8;  // 펼치기 전에 보여 줄 제품 수 (두 줄)

  /* ---- 무료 스트릿 룩북 18장 -------------------------------------------
     AI로 미리 만들어 둔 이미지. 톤·상황 태그와, 사진 속 가방·신발 색,
     금속(웜/쿨) 톤을 함께 적어 두고 고른 조건과 가까운 9장을 골라 씁니다.
     `bag` · `shoe` · `metal` 은 사진을 보고 적은 값입니다. */
  const LOOKBOOKS = [
    { id: "lb-01", file: "lb-01.jpg",
      top: ["ivory"], bottom: ["denim"], occ: ["weekend", "brunch", "airport"],
      bag: "brown", shoe: "black", metal: "warm",
      alt: "올리브 야상에 아이보리 터틀넥, 데님 — 가을 파리 골목",
      desc: "올리브 야상 · 데님 · 브라운 백" },
    { id: "lb-02", file: "lb-02.jpg",
      top: ["beige"], bottom: ["black"], occ: ["office", "airport", "gallery"],
      bag: "black", shoe: "black", metal: "warm",
      alt: "카멜 롱 코트에 베이지 니트, 블랙 슬랙스 — 출근룩",
      desc: "카멜 코트 · 블랙 슬랙스 · 블랙 백" },
    { id: "lb-03", file: "lb-03.jpg",
      top: ["ivory"], bottom: ["ivory"], occ: ["guest", "office", "gallery"],
      bag: "ivory", shoe: "ivory", metal: "warm",
      alt: "아이보리 트위드 재킷과 아이보리 와이드 팬츠 — 하객룩",
      desc: "아이보리 수트 · 아이보리 백" },
    { id: "lb-04", file: "lb-04.jpg",
      top: ["black"], bottom: ["denim"], occ: ["date", "weekend", "brunch"],
      bag: "black", shoe: "black", metal: "cool",
      alt: "블랙 블레이저에 블랙 니트, 생지 데님 — 저녁 카페",
      desc: "블랙 블레이저 · 생지 데님 · 블랙 백" },
    { id: "lb-05", file: "lb-05.jpg",
      top: ["silver"], bottom: ["grey"], occ: ["office", "weekend", "airport", "gallery"],
      bag: "grey", shoe: "grey", metal: "cool",
      alt: "그레이 캐시미어 코트와 그레이 와이드 팬츠 — 출근룩",
      desc: "그레이 코트 · 그레이 팬츠 · 그레이 백" },
    { id: "lb-06", file: "lb-06.jpg",
      top: ["beige"], bottom: ["black"], occ: ["date", "gallery", "party"],
      bag: "black", shoe: "black", metal: "warm",
      alt: "베이지 트렌치코트에 블랙 새틴 스커트 — 데이트",
      desc: "베이지 트렌치 · 블랙 스커트 · 블랙 백" },
    { id: "lb-07", file: "lb-07.jpg",
      top: ["navy"], bottom: ["ivory"], occ: ["dinner", "date", "party"],
      bag: "ivory", shoe: "beige", metal: "warm",
      alt: "네이비 실크 블라우스와 샴페인 새틴 스커트 — 디너",
      desc: "네이비 블라우스 · 샴페인 스커트 · 아이보리 클러치" },
    { id: "lb-08", file: "lb-08.jpg",
      top: ["black"], bottom: ["beige"], occ: ["dinner", "office", "gallery"],
      bag: "black", shoe: "black", metal: "warm",
      alt: "블랙 터틀넥에 카멜 와이드 팬츠, 롱 코트 — 갤러리",
      desc: "블랙 터틀넥 · 카멜 팬츠 · 블랙 백" },
    { id: "lb-09", file: "lb-09.jpg",
      top: ["ivory"], bottom: ["beige"], occ: ["guest", "date", "brunch"],
      bag: "brown", shoe: "ivory", metal: "warm",
      alt: "크림 블라우스에 카멜 플리츠 스커트 — 가든 웨딩",
      desc: "크림 블라우스 · 카멜 스커트 · 브라운 백" },
    { id: "lb-10", file: "lb-10.jpg",
      top: ["beige"], bottom: ["denim", "lightdenim"], occ: ["weekend", "brunch", "airport"],
      bag: "brown", shoe: "white", metal: "warm",
      alt: "카멜 니트 카디건에 빈티지 데님 — 주말 마켓",
      desc: "카멜 카디건 · 데님 · 브라운 백" },
    { id: "lb-11", file: "lb-11.jpg",
      top: ["silver"], bottom: ["black"], occ: ["dinner", "date", "party"],
      bag: "black", shoe: "black", metal: "cool",
      alt: "그레이 테일러드 재킷에 블랙 슬랙스 — 도심 저녁",
      desc: "그레이 재킷 · 블랙 슬랙스 · 블랙 백" },
    { id: "lb-12", file: "lb-12.jpg",
      top: ["navy"], bottom: ["grey"], occ: ["office", "guest", "gallery", "airport"],
      bag: "black", shoe: "grey", metal: "cool",
      alt: "네이비 재킷에 블루 셔츠, 그레이 슬랙스 — 출근룩",
      desc: "네이비 재킷 · 그레이 슬랙스 · 블랙 백" },
    { id: "lb-13", file: "lb-13.jpg",
      top: ["olive"], bottom: ["olive"], occ: ["weekend", "date", "airport", "brunch"],
      bag: "brown", shoe: "black", metal: "warm",
      alt: "올리브 셔츠에 올리브 카키 와이드 팬츠 — 가을 파리 골목",
      desc: "올리브 셔츠 · 카키 팬츠 · 브라운 백" },
    { id: "lb-14", file: "lb-14.jpg",
      top: ["mocha"], bottom: ["ivory"], occ: ["office", "date", "brunch", "gallery"],
      bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 스웨이드 재킷에 아이보리 와이드 팬츠 — 밀라노 안뜰",
      desc: "모카 재킷 · 아이보리 팬츠 · 브라운 백" },
    { id: "lb-15", file: "lb-15.jpg",
      top: ["burgundy"], bottom: ["black"], occ: ["dinner", "date", "party"],
      bag: "black", shoe: "black", metal: "warm",
      alt: "버건디 실크 블라우스에 블랙 슬랙스 — 호텔 라운지",
      desc: "버건디 블라우스 · 블랙 슬랙스 · 골드 주얼리" },
    { id: "lb-16", file: "lb-16.jpg",
      top: ["navy"], bottom: ["lightdenim"], occ: ["weekend", "brunch", "airport"],
      bag: "black", shoe: "white", metal: "cool",
      alt: "네이비 니트에 연청 데님, 화이트 스니커즈 — 주말 서점가",
      desc: "네이비 니트 · 연청 데님 · 실버 워치" },
    { id: "lb-17", file: "lb-17.jpg",
      top: ["ivory"], bottom: ["olive"], occ: ["office", "weekend", "gallery", "brunch"],
      bag: "brown", shoe: "ivory", metal: "warm",
      alt: "아이보리 실크 셔츠에 올리브 카키 와이드 팬츠 — 미술관 계단",
      desc: "아이보리 셔츠 · 카키 팬츠 · 브라운 백" },
    { id: "lb-18", file: "lb-18.jpg",
      top: ["silver"], bottom: ["navy"], occ: ["office", "dinner", "airport", "gallery"],
      bag: "black", shoe: "black", metal: "cool",
      alt: "라이트 그레이 터틀넥에 네이비 슬랙스 — 저녁 도심",
      desc: "그레이 터틀넥 · 네이비 슬랙스 · 실버 주얼리" }
  ];

  /* ---- 상의 색감 톤 (8) ------------------------------------------------ */
  const TOP_TONES = [
    { id: "ivory", name: "아이보리·화이트", chip: "#F2ECDF", ring: "#D6CCB8" },
    { id: "black", name: "블랙·차콜", chip: "#26262A", ring: "#4A4A50" },
    { id: "beige", name: "베이지·카멜", chip: "#C6A379", ring: "#A98357" },
    { id: "mocha", name: "모카·브라운", chip: "#8B6A4E", ring: "#6E5140" },
    { id: "olive", name: "올리브·카키", chip: "#6E7048", ring: "#565839" },
    { id: "navy", name: "네이비", chip: "#2E3A52", ring: "#44506B" },
    { id: "burgundy", name: "버건디·와인", chip: "#6E2A35", ring: "#55202A" },
    { id: "silver", name: "그레이·실버", chip: "#B7BCC1", ring: "#969CA2" }
  ];

  /* ---- 하의 색감 톤 (8) ------------------------------------------------ */
  const BOTTOM_TONES = [
    { id: "black", name: "블랙·차콜", chip: "#26262A", ring: "#4A4A50" },
    { id: "denim", name: "생지·데님", chip: "#3C5372", ring: "#2C3E58" },
    { id: "lightdenim", name: "연청", chip: "#8FA6C0", ring: "#7690AC" },
    { id: "ivory", name: "아이보리·크림", chip: "#EFE6D6", ring: "#D4C9B5" },
    { id: "beige", name: "베이지·브라운", chip: "#997757", ring: "#7E6042" },
    { id: "olive", name: "올리브·카키", chip: "#6E7048", ring: "#565839" },
    { id: "grey", name: "그레이", chip: "#8B8F94", ring: "#72767B" },
    { id: "navy", name: "네이비", chip: "#2E3A52", ring: "#44506B" }
  ];

  /* ---- 상황(Occasion) — 9종 -------------------------------------------- */
  const OCCASIONS = [
    { id: "office", name: "출근룩", en: "Office" },
    { id: "date", name: "데이트", en: "Date" },
    { id: "guest", name: "하객룩", en: "Guest" },
    { id: "dinner", name: "모임·디너", en: "Dinner" },
    { id: "weekend", name: "주말 캐주얼", en: "Weekend" },
    { id: "airport", name: "여행·공항", en: "Travel" },
    { id: "brunch", name: "브런치·카페", en: "Brunch" },
    { id: "gallery", name: "전시·갤러리", en: "Gallery" },
    { id: "party", name: "파티·연말", en: "Party" }
  ];

  /* ---- 구글 이미지 검색용 영문 키워드 ---------------------------------- */
  const TOP_TONE_EN = {
    ivory: "ivory white knit", black: "black top", beige: "beige camel knit",
    mocha: "mocha brown", olive: "olive khaki", navy: "navy blouse",
    burgundy: "burgundy wine", silver: "grey silver top"
  };
  const BOTTOM_TONE_EN = {
    black: "black trousers", denim: "blue denim jeans", lightdenim: "light blue denim jeans",
    ivory: "ivory cream trousers", beige: "beige brown trousers", olive: "olive khaki trousers",
    grey: "grey trousers", navy: "navy trousers"
  };
  const OCCASION_EN = {
    office: "office outfit", date: "date night outfit", guest: "wedding guest outfit",
    dinner: "dinner outfit", weekend: "casual outfit", airport: "airport travel chic",
    brunch: "brunch cafe casual", gallery: "art gallery minimal", party: "evening party cocktail"
  };

  /* ---- 제품 → 아이템 종류 ----------------------------------------------
     보석함 제품에는 카테고리가 없습니다. 제품명·스펙·메모의 낱말로 먼저 찾고,
     없으면 정가 카탈로그(catalog.js)의 카테고리로 한 번 더 확인합니다. */
  const TYPE_RULES = [
    { id: "watch", ko: "워치", en: "watch",
      words: ["워치", "시계", "watch", "크로노", "chrono"] },
    { id: "bag", ko: "백", en: "bag",
      words: ["가방", "백", "bag", "토트", "tote", "숄더", "shoulder", "크로스", "crossbody",
        "클러치", "clutch", "파우치", "pouch", "버킷", "bucket", "쇼퍼", "shopper",
        "월렛", " wallet", "지갑"] },
    { id: "jewelry", ko: "주얼리", en: "jewelry",
      words: ["목걸이", "펜던트", "네크리스", "necklace", "pendant", "브레이슬릿", "팔찌", "뱅글",
        "bracelet", "bangle", "반지", "링", "ring", "귀걸이", "이어링", "earring", "브로치", "brooch",
        "참", "charm"] },
    { id: "shoes", ko: "슈즈", en: "shoes",
      words: ["슈즈", "구두", "힐", "부츠", "스니커즈", "샌들", "로퍼", "뮬",
        "shoes", "heel", "boots", "sneaker", "sandal", "loafer", "mule"] },
    { id: "belt", ko: "벨트", en: "belt", words: ["벨트", "belt"] },
    { id: "scarf", ko: "스카프", en: "scarf", words: ["스카프", "머플러", "숄", "scarf", "muffler", "shawl"] },
    { id: "sunglasses", ko: "선글라스", en: "sunglasses", words: ["선글라스", "안경", "sunglasses"] },
    { id: "apparel", ko: "의상", en: "outfit",
      words: ["코트", "재킷", "자켓", "니트", "셔츠", "원피스", "스커트", "팬츠", "슬랙스",
        "jacket", "coat", "knit", "shirt", "dress", "skirt", "pants", "trousers"] }
  ];

  /* ---- 제품 → 색 --------------------------------------------------------
     금속(골드·실버)을 먼저 봅니다 — "은장 캐비어"처럼 장식 색이 먼저 나오는
     스펙이 많기 때문입니다. */
  const COLOR_RULES = [
    { id: "gold", words: ["골드", "옐골", "금장", "로즈골드", "gold"] },
    { id: "silver", words: ["실버", "은장", "스틸", "백금", "화이트골드", "플래티넘", "silver", "steel", "platinum"] },
    { id: "black", words: ["블랙", "검정", "검은", "차콜", "black", "noir", "charcoal"] },
    { id: "brown", words: ["브라운", "모카", "카멜", "코냑", "토프", "갈색", "brown", "mocha", "camel", "tan", "cognac", "taupe"] },
    { id: "beige", words: ["베이지", "크림", "에크루", "beige", "ecru"] },
    { id: "ivory", words: ["아이보리", "화이트", "ivory", "white"] },
    { id: "grey", words: ["그레이", "회색", "grey", "gray"] },
    { id: "navy", words: ["네이비", "블루", "인디고", "데님", "navy", "blue", "indigo", "denim"] },
    { id: "burgundy", words: ["버건디", "와인", "burgundy", "wine"] },
    { id: "red", words: ["레드", "red"] },
    { id: "pink", words: ["핑크", "로즈", "pink", "rose"] },
    { id: "olive", words: ["올리브", "카키", "olive", "khaki"] },
    { id: "green", words: ["그린", "green"] }
  ];

  const COLOR_LABEL = {
    black: "블랙", brown: "브라운", beige: "베이지", ivory: "아이보리", grey: "그레이",
    navy: "네이비", gold: "골드", silver: "실버", burgundy: "버건디", red: "레드",
    pink: "핑크", olive: "올리브", green: "그린"
  };
  const COLOR_EN = {
    black: "black", brown: "mocha brown", beige: "beige", ivory: "ivory", grey: "grey",
    navy: "navy", gold: "gold", silver: "silver", burgundy: "burgundy wine", red: "red",
    pink: "pink", olive: "olive khaki", green: "green"
  };
  const TYPE_LABEL = {};
  const TYPE_EN = {};
  TYPE_RULES.forEach((t) => { TYPE_LABEL[t.id] = t.ko; TYPE_EN[t.id] = t.en; });

  /* ---- 정렬 가중치 ------------------------------------------------------
     같은 계열(아이보리↔베이지, 블랙↔그레이 …)은 조금만 더해 가까운 순서를 만듭니다. */
  const TOP_FAMILY = {
    ivory: "light", beige: "light", mocha: "warm", black: "dark",
    olive: "earthy", navy: "cool", burgundy: "warm", silver: "neutral"
  };
  const BOTTOM_FAMILY = {
    ivory: "light", beige: "warm", black: "dark", denim: "blue", lightdenim: "lightblue",
    olive: "earthy", grey: "neutral", navy: "cool"
  };
  const COLOR_FAMILY = {
    black: "dark", grey: "neutral", ivory: "light", beige: "warm", brown: "warm",
    navy: "cool", gold: "warm", silver: "cool", burgundy: "warm", red: "warm",
    pink: "warm", olive: "earthy", green: "earthy"
  };
  const BAG_FAMILY = { black: "dark", brown: "warm", ivory: "light", grey: "neutral" };
  const SHOE_FAMILY = { black: "dark", ivory: "light", white: "light", grey: "neutral", beige: "warm" };
  const PRODUCT_CAP = 120;   // 제품이 정렬에 더할 수 있는 최대 점수 (톤 선택을 덮지 않게)

  /* ================================================================ 상태 */
  const settings = {
    topTone: "ivory",
    bottomTone: "denim",
    occasion: "weekend",
    lookOrder: []          // 코디에 담은 제품 id (0~2점)
  };

  const ui = {
    built: false, el: {}, expanded: false
  };

  const colorCache = new Map();   // 제품 사진에서 읽은 색 (한 번만 계산)

  /* ================================================================ 저장 */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_KEY);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return;
      if (TOP_TONES.some((t) => t.id === o.topTone)) settings.topTone = o.topTone;
      if (BOTTOM_TONES.some((t) => t.id === o.bottomTone)) settings.bottomTone = o.bottomTone;
      if (OCCASIONS.some((t) => t.id === o.occasion)) settings.occasion = o.occasion;
      if (Array.isArray(o.lookOrder)) settings.lookOrder = o.lookOrder.filter((x) => typeof x === "string");
    } catch (e) { /* 깨진 값이면 기본값으로 */ }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        topTone: settings.topTone,
        bottomTone: settings.bottomTone,
        occasion: settings.occasion,
        lookOrder: settings.lookOrder
      }));
    } catch (e) { /* 저장이 막혀도 화면은 동작 */ }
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

  function brandEn(b) {
    const s = String(b || "").trim();
    if (!s) return "";
    const list = Array.isArray(window.WORTHIQUE_BRANDS) ? window.WORTHIQUE_BRANDS : [];
    const hit = list.find((x) => x && (x.name === s || String(x.en || "").toLowerCase() === s.toLowerCase()));
    if (hit) return String(hit.en || "");
    return /[가-힣]/.test(s) ? "" : s;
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

  /* 쇼룸 탭이 화면에 떠 있는지 */
  function isVisible() {
    const pane = document.getElementById("tab-showroom");
    return !!(pane && pane.classList.contains("active"));
  }

  function toneName(list, id) {
    const t = list.find((x) => x.id === id);
    return t ? t.name : "";
  }

  function occasionOf(id) {
    return OCCASIONS.find((o) => o.id === id) || OCCASIONS[0];
  }

  function lookbookUrl(lk) {
    return SCRIPT_DIR + LOOK_DIR + lk.file;
  }

  /* ======================================================== 제품 → 키워드 */
  /* 카탈로그에서 같은 브랜드·제품명을 찾아 카테고리와 영문명을 가져옵니다.
     띄어쓰기·대소문자는 무시하고 비교합니다. */
  function normKey(v) {
    return String(v || "").toLowerCase().replace(/\s+/g, "");
  }

  function catalogHit(it) {
    const list = window.WORTHIQUE_CATALOG;
    if (!Array.isArray(list)) return null;
    const brand = normKey(it.brand);
    const name = normKey(it.name);
    if (!brand || !name) return null;
    return list.find((c) => {
      if (!c || normKey(c.brand) !== brand || !c.name) return false;
      const cn = normKey(c.name);
      return cn === name || cn.indexOf(name) >= 0 || name.indexOf(cn) >= 0;
    }) || null;
  }

  function detectType(low) {
    for (let i = 0; i < TYPE_RULES.length; i++) {
      const rule = TYPE_RULES[i];
      for (let j = 0; j < rule.words.length; j++) {
        if (low.indexOf(rule.words[j]) >= 0) return rule.id;
      }
    }
    return "";
  }

  function detectColor(low) {
    for (let i = 0; i < COLOR_RULES.length; i++) {
      const rule = COLOR_RULES[i];
      for (let j = 0; j < rule.words.length; j++) {
        if (low.indexOf(rule.words[j]) >= 0) return rule.id;
      }
    }
    return "";
  }

  /* 제품 사진의 가운데 색 — 이름·스펙에 색이 없을 때만 씁니다.
     (사진이 다른 사이트에 있으면 브라우저가 색을 읽지 못하게 막습니다. 그때는 그냥 건너뜁니다.) */
  function photoColorId(it, type) {
    const key = String(it.id) + "|" + String(it.photo_path || "");
    if (colorCache.has(key)) return colorCache.get(key);
    colorCache.set(key, "");
    const url = photoUrlFor(it);
    if (!url) return "";
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        let id = "";
        try { id = sampleColor(img, type); } catch (e) { id = ""; }
        if (!id) return;
        colorCache.set(key, id);
        if (isVisible()) { paintItems(); renderGrid(); syncPinLink(); }
      };
      img.onerror = () => {};
      img.src = url;
    } catch (e) { /* 무시 */ }
    return "";
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l: l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return { h: h * 60, s: s, l: l };
  }

  function sampleColor(img, type) {
    const S = 14;
    const c = document.createElement("canvas");
    c.width = S; c.height = S;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return "";
    ctx.drawImage(img, 0, 0, S, S);
    const d = ctx.getImageData(0, 0, S, S).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = 2; y < S - 2; y++) {
      for (let x = 2; x < S - 2; x++) {
        const i = (y * S + x) * 4;
        if (d[i + 3] < 160) continue;
        const R = d[i], G = d[i + 1], B = d[i + 2];
        const h = rgbToHsl(R, G, B);
        if (h.l > 0.93 && h.s < 0.12) continue;     // 흰 배경
        r += R; g += G; b += B; n++;
      }
    }
    if (n < 12) return "";
    return classifyColor(rgbToHsl(r / n, g / n, b / n), type);
  }

  function classifyColor(hsl, type) {
    const h = hsl.h, s = hsl.s, l = hsl.l;
    const metal = type === "jewelry" || type === "watch";
    if (l < 0.18) return "black";
    if (metal) {
      if (s < 0.16) return l > 0.55 ? "silver" : "";
      if (h >= 22 && h <= 60 && s >= 0.22) return "gold";
      if (s < 0.3 && l > 0.7) return "silver";
      return "";
    }
    if (s < 0.1) return l > 0.8 ? "ivory" : (l > 0.45 ? "grey" : "black");
    if (h >= 15 && h < 48) return l < 0.42 ? "brown" : "beige";
    if (h >= 48 && h < 78) return "beige";
    if (h < 15 || h >= 340) return "red";
    if (h >= 180 && h < 265) return l < 0.4 ? "navy" : "navy";
    if (h >= 78 && h < 180) return "green";
    if (h >= 265 && h < 340) return "pink";
    return "";
  }

  function traitsOf(it) {
    const text = [it.brand, it.name, it.spec, it.memo].join(" ")
      .toLowerCase()
      .replace(/백금/g, "플래티넘");
    let type = detectType(text);
    let cat = "";
    if (!type) {
      const hit = catalogHit(it);
      cat = hit ? String(hit.category || "") : "";
      if (cat === "가방") type = "bag";
      else if (cat === "시계") type = "watch";
      else if (cat === "주얼리") type = "jewelry";
    }
    const color0 = detectColor(text);
    /* 가방·의상의 "은장·금장"은 장식 색이지 제품 색이 아닙니다 —
       그럴 때는 사진에서 색을 읽고, 읽지 못하면 색 없이 씁니다. */
    let color = color0;
    if ((color0 === "gold" || color0 === "silver") && type !== "jewelry" && type !== "watch") color = "";
    if (!color) color = photoColorId(it, type);
    const ko = [COLOR_LABEL[color] || "", TYPE_LABEL[type] || ""].filter(Boolean).join(" ");
    const en = [COLOR_EN[color] || "", TYPE_EN[type] || ""].filter(Boolean).join(" ");
    return { it: it, type: type, color: color, ko: ko, en: en };
  }

  /* ============================================================ 선택 계산 */
  function selectedIds() {
    const all = vaultItems();
    const known = new Set(all.map((it) => it.id));
    const list = (settings.lookOrder || []).filter((id) => known.has(id)).slice(0, MAX_ITEMS);
    settings.lookOrder = list;
    return list;
  }

  function selectedTraits() {
    return selectedIds().map(findItem).filter(Boolean).map(traitsOf);
  }

  /* ============================================================== 정렬 */
  /* 고른 조합마다 조금씩 다른 순서가 되도록 고정된 회전값을 씁니다. */
  function lookSalt() {
    const s = settings.topTone + "|" + settings.bottomTone + "|" + settings.occasion + "|" + (settings.lookOrder || []).join(",");
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % LOOKBOOKS.length;
  }

  function itemScore(lk, tr) {
    const fam = COLOR_FAMILY[tr.color] || "";
    if (tr.type === "bag") {
      if (!tr.color) return 14;
      if (lk.bag === tr.color) return 56;
      return BAG_FAMILY[lk.bag] === fam ? 20 : 0;
    }
    if (tr.type === "shoes") {
      if (!tr.color) return 10;
      if (lk.shoe === tr.color) return 40;
      return SHOE_FAMILY[lk.shoe] === fam ? 14 : 0;
    }
    if (tr.type === "jewelry" || tr.type === "watch") {
      const base = tr.type === "watch" ? 34 : 46;
      if (tr.color === "gold") return lk.metal === "warm" ? base : 10;
      if (tr.color === "silver") return lk.metal === "cool" ? base : 10;
      if (tr.color && fam) return lk.metal === fam ? Math.max(10, base - 12) : 8;
      return 12;
    }
    /* 벨트·스카프·의상 등 — 색 계열이 코디 팔레트와 맞으면 조금 더 */
    if (!tr.color) return 6;
    const topFam = TOP_FAMILY[lk.top[0]] || "";
    const bottomFam = BOTTOM_FAMILY[lk.bottom[0]] || "";
    if (fam && (fam === topFam || fam === bottomFam)) return 30;
    return 8;
  }

  function rankedLookbooks() {
    const topFam = TOP_FAMILY[settings.topTone];
    const bottomFam = BOTTOM_FAMILY[settings.bottomTone];
    const traits = selectedTraits();
    const salt = lookSalt();
    return LOOKBOOKS.map((lk, i) => {
      let score = 0;
      if (lk.top.indexOf(settings.topTone) >= 0) score += 100;
      else if (lk.top.some((t) => TOP_FAMILY[t] === topFam)) score += 18;
      if (lk.bottom.indexOf(settings.bottomTone) >= 0) score += 100;
      else if (lk.bottom.some((b) => BOTTOM_FAMILY[b] === bottomFam)) score += 18;
      if (lk.occ.indexOf(settings.occasion) >= 0) score += 60;
      let product = 0;
      traits.forEach((tr) => { product += itemScore(lk, tr); });
      score += Math.min(PRODUCT_CAP, product);
      return { lk: lk, score: score, tie: (i - salt + LOOKBOOKS.length) % LOOKBOOKS.length };
    }).sort((a, b) => b.score - a.score || a.tie - b.tie).map((x) => x.lk);
  }

  /* ==================================================== 구글 코디 검색 */
  function googleKeywords() {
    const brands = [];
    const itemsEn = [];
    selectedTraits().forEach((tr) => {
      const b = brandEn(tr.it.brand);
      if (b && brands.indexOf(b) < 0 && brands.length < 2) brands.push(b);
      if (tr.en && itemsEn.indexOf(tr.en) < 0 && itemsEn.length < 2) itemsEn.push(tr.en);
    });
    return brands.concat(itemsEn, [
      TOP_TONE_EN[settings.topTone] || "",
      BOTTOM_TONE_EN[settings.bottomTone] || "",
      OCCASION_EN[settings.occasion] || "",
      "street style lookbook"
    ]).filter(Boolean);
  }

  function googleImageUrl() {
    return "https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(googleKeywords().join(" "));
  }

  function syncPinLink() {
    if (!ui.el.pin) return;
    ui.el.pin.href = googleImageUrl();
    if (ui.el.pinHint) ui.el.pinHint.textContent = googleKeywords().join(" · ");
  }

  /* =============================================================== UI 구축 */
  const MARKUP = `
  <div class="sr-backdrop sr-tab-root" id="srRoot">
    <div class="sr-sheet sr-sheet-tab" role="region" aria-label="코디 룩북">
      <div class="sr-head">
        <div class="sr-head-l">
          <div class="sr-eyebrow">Styling Lookbook</div>
          <h3 class="sr-head-title">코디 룩북</h3>
          <p class="sr-head-sub">내 명품에 어울리는 스트릿 코디 아홉 가지</p>
        </div>
      </div>

      <div class="sr-body" id="srBody">
        <section class="sr-sec" id="srSecTone">
          <div class="sr-sec-head">
            <span class="sr-sec-title">코디 톤</span>
            <span class="sr-sec-sub">의상 색감과 상황을 고릅니다</span>
          </div>

          <div class="sr-tone-block">
            <div class="sr-tone-label">상의 색감 톤</div>
            <div class="sr-tone-row" id="srTopTones" data-no-swipe></div>
          </div>

          <div class="sr-tone-block">
            <div class="sr-tone-label">하의 색감 톤</div>
            <div class="sr-tone-row" id="srBottomTones" data-no-swipe></div>
          </div>

          <div class="sr-tone-block">
            <div class="sr-tone-label">상황</div>
            <div class="sr-occ-row" id="srOccasions" data-no-swipe></div>
          </div>
        </section>

        <section class="sr-sec" id="srSecItems">
          <div class="sr-sec-head">
            <span class="sr-sec-title">코디에 담을 제품 <em id="srCount">0 / 2</em></span>
            <span class="sr-sec-sub">선택 · 최대 2점</span>
          </div>
          <div class="sr-item-grid" id="srItems" data-no-swipe></div>
          <button class="sr-more" id="srMore" type="button" hidden>제품 더 보기</button>
          <p class="sr-note" id="srNote"></p>
          <p class="sr-empty" id="srNoItems" hidden>보석함에 등록된 제품이 없어요.<br />제품을 등록하면 코디에 담아 어울리는 순서로 볼 수 있어요.</p>
        </section>

        <section class="sr-sec sr-sec-free" id="srSecFree">
          <div class="sr-sec-head">
            <span class="sr-sec-title">추천 스트릿 룩북 <em id="srFreeCount">(9)</em></span>
            <span class="sr-sec-sub">무료 · 앱에서 바로</span>
          </div>
          <p class="sr-free-tags" id="srFreeTags"></p>
          <div class="sr-free-grid" id="srFreeGrid" data-no-swipe></div>
          <p class="sr-free-desc">마음에 드는 사진을 탭하면 크게 볼 수 있어요.</p>
        </section>

        <section class="sr-sec sr-sec-pin" id="srSecPin">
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
      </div>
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
    /* 룩북은 모달이 아니라 하단 `룩북` 탭 안에 상주합니다. */
    const mount = document.getElementById("srTabMount") || document.body;
    mount.appendChild(host);

    ui.el.root = host;
    ui.el.body = document.getElementById("srBody");
    ui.el.topTones = document.getElementById("srTopTones");
    ui.el.bottomTones = document.getElementById("srBottomTones");
    ui.el.occasions = document.getElementById("srOccasions");
    ui.el.items = document.getElementById("srItems");
    ui.el.more = document.getElementById("srMore");
    ui.el.count = document.getElementById("srCount");
    ui.el.note = document.getElementById("srNote");
    ui.el.noItems = document.getElementById("srNoItems");
    ui.el.secItems = document.getElementById("srSecItems");
    ui.el.freeCount = document.getElementById("srFreeCount");
    ui.el.freeTags = document.getElementById("srFreeTags");
    ui.el.freeGrid = document.getElementById("srFreeGrid");
    ui.el.pin = document.getElementById("srPin");
    ui.el.pinHint = document.getElementById("srPinHint");
    ui.el.lightbox = document.getElementById("srLightbox");
    ui.el.lbImg = document.getElementById("srLbImg");
    ui.el.lbCap = document.getElementById("srLbCap");
    ui.el.lbClose = document.getElementById("srLbClose");

    /* ---- 색감·상황 칩 */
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
      afterChange();
    });
    ui.el.bottomTones.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-bottom]");
      if (!btn || settings.bottomTone === btn.dataset.bottom) return;
      settings.bottomTone = btn.dataset.bottom;
      saveSettings();
      afterChange();
    });
    ui.el.occasions.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-occasion]");
      if (!btn || settings.occasion === btn.dataset.occasion) return;
      settings.occasion = btn.dataset.occasion;
      saveSettings();
      afterChange();
    });

    /* ---- 코디에 담을 제품 */
    ui.el.more.addEventListener("click", () => {
      ui.expanded = !ui.expanded;
      paintItems();
    });
    ui.el.items.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-id]");
      if (!btn) return;
      const id = btn.dataset.id;
      const list = selectedIds().slice();
      const idx = list.indexOf(id);
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        if (list.length >= MAX_ITEMS) {
          toast("코디에는 " + MAX_ITEMS + "점까지 담을 수 있어요.");
          return;
        }
        list.push(id);
      }
      settings.lookOrder = list;
      saveSettings();
      paintItems();
      renderGrid();
      syncPinLink();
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

    ui.built = true;
  }

  /* ============================================================ 그리기 */
  function paintChips() {
    if (!ui.el.topTones) return;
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

  /* 사진이 없는 제품 — 깨진 사진 대신 브랜드 첫 글자를 세리프로 올린 카드 */
  function noPhotoHtml(it) {
    const ch = String(it.brand || it.name || "W").trim().charAt(0) || "W";
    return `<span class="sr-item-mono" aria-hidden="true">${escHtml(ch.toUpperCase())}</span>`;
  }

  function paintItems() {
    if (!ui.el.items) return;
    const all = vaultItems();
    const chosen = selectedIds();
    ui.el.count.textContent = chosen.length + " / " + MAX_ITEMS;

    /* 담은 제품이 접힌 자리에 있으면 두 줄을 넘게 펼쳐 번호가 보이게 합니다. */
    const pickedBeyond = chosen.some((id) => all.findIndex((it) => it.id === id) >= COLLAPSED_ITEMS);
    const showAll = ui.expanded || pickedBeyond;
    const shown = showAll ? all : all.slice(0, COLLAPSED_ITEMS);

    ui.el.items.innerHTML = shown.map((it) => {
      const idx = chosen.indexOf(it.id);
      const on = idx >= 0;
      const url = photoUrlFor(it);
      const photo = url
        ? `<img src="${escHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
        : noPhotoHtml(it);
      return `
        <button type="button" class="sr-item${on ? " active" : ""}" data-id="${escHtml(it.id)}" aria-pressed="${on ? "true" : "false"}">
          <span class="sr-item-photo">${photo}${on ? `<span class="sr-item-no">${idx + 1}</span>` : ""}</span>
          <span class="sr-item-brand">${escHtml(brandText(it.brand))}</span>
          <span class="sr-item-name">${escHtml(it.name || "")}</span>
        </button>`;
    }).join("");

    ui.el.noItems.hidden = all.length > 0;
    if (ui.el.more) {
      ui.el.more.hidden = all.length <= COLLAPSED_ITEMS;
      ui.el.more.textContent = showAll
        ? "제품 접기"
        : "제품 더 보기 (" + (all.length - COLLAPSED_ITEMS) + ")";
      ui.el.more.setAttribute("aria-expanded", showAll ? "true" : "false");
    }

    if (ui.el.note) {
      const traits = selectedTraits();
      const words = traits.map((t) => t.ko).filter(Boolean);
      if (all.length && chosen.length && words.length) {
        ui.el.note.hidden = false;
        ui.el.note.textContent = "담은 제품 — " + words.join(" · ") + " 기준으로 정렬했어요.";
      } else if (all.length) {
        ui.el.note.hidden = false;
        ui.el.note.textContent = "제품을 고르면 그 제품에 어울리는 순서로 9장이 다시 정렬돼요.";
      } else {
        ui.el.note.hidden = true;
        ui.el.note.textContent = "";
      }
    }
  }

  function renderGrid() {
    if (!ui.el.freeGrid) return;
    const ranked = rankedLookbooks().slice(0, SLOTS);
    if (ui.el.freeCount) ui.el.freeCount.textContent = "(" + ranked.length + ")";

    if (ui.el.freeTags) {
      const words = [
        toneName(TOP_TONES, settings.topTone),
        toneName(BOTTOM_TONES, settings.bottomTone),
        occasionOf(settings.occasion).name
      ].concat(selectedTraits().map((t) => t.ko).filter(Boolean));
      ui.el.freeTags.textContent = words.filter(Boolean).join(" · ");
    }

    ui.el.freeGrid.innerHTML = ranked.map((lk) => `
      <button type="button" class="sr-free-item" data-lb="${escHtml(lk.id)}"
        aria-label="${escHtml(lk.alt)} — 크게 보기">
        <img src="${escHtml(lookbookUrl(lk))}" alt="${escHtml(lk.alt)}"
          loading="lazy" decoding="async" />
      </button>`).join("");
  }

  /* 톤·상황·제품이 바뀌면 9장을 다시 그리고, 검색 링크도 함께 맞춥니다. */
  function afterChange() {
    paintChips();
    paintItems();
    renderGrid();
    syncPinLink();
  }

  /* ============================================================ 라이트박스 */
  function openLightbox(id) {
    const lk = LOOKBOOKS.find((x) => x.id === id);
    if (!lk || !ui.el.lightbox) return;
    ui.el.lbImg.src = lookbookUrl(lk);
    ui.el.lbImg.alt = lk.alt;
    if (ui.el.lbCap) ui.el.lbCap.textContent = lk.desc || lk.alt;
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

  /* ================================================================ 탭 열기 */
  /* 하단 `룩북` 탭이 열릴 때마다 호출됩니다 (최초 1회에 탭 안으로 마운트). */
  function enter() {
    build();
    selectedIds();          // 보석함에서 지워진 제품은 선택에서도 뺍니다
    saveSettings();
    paintChips();
    paintItems();
    renderGrid();
    syncPinLink();
    try { ui.el.body.scrollTop = 0; } catch (e) { /* 무시 */ }
  }

  /* 예전 모달 진입점 호환 */
  const open = enter;

  function close() {
    closeLightbox();
  }

  /* ================================================================ 시작점 */
  loadSettings();
  build();

  window.WorthiqueShowroom = {
    open: open,
    enter: enter,
    close: close,
    settings: settings,
    render: renderGrid,
    /* 화면 확인·디버깅용 — 보이는 상태를 바꾸지 않는 읽기 도구 */
    debug: {
      traits: () => vaultItems().map((it) => {
        const t = traitsOf(it);
        return { id: it.id, brand: it.brand, name: it.name, type: t.type, color: t.color, ko: t.ko };
      }),
      ranked: () => rankedLookbooks().map((lk) => lk.id),
      keywords: () => googleKeywords()
    },
    get mode() { return "lookbook"; }
  };
})();
