/**
 * Worthique (워티크) — 코디 룩북
 * ---------------------------------------------------------------------------
 * 하단 `룩북` 탭(2번째). 내 보석함의 명품에 어울리는 스트릿 코디 3장을
 * 앱 안에서 무료로 보여 줍니다 — 서버 호출도, 로그인도, 비용도 0원.
 *
 *  화면 순서 (위 → 아래) — 조건은 컴팩트하게 두 줄로
 *    1. 상의 색상   (12가지) — 글자 없는 원형 컬러 스와치 한 줄, 고른 색 이름은 라벨 옆에
 *    2. 하의 색상   (11가지) — 같은 방식
 *    3. 상의·하의 종류 — 한 줄에 나란히 놓인 두 개의 셀렉트 박스
 *    4. 코디에 담을 제품 (0~2점) — 보석함 제품, 한 줄
 *    5. 추천 스트릿 룩북 (1~3) — 3열 한 줄, 고른 색에 정말 맞는 사진만. 탭하면 크게 보기
 *    6. 🔍 구글에서 이 코디 찾아보기 — 새 탭
 *
 *  색상표 순서 — 상의 색상과 하의 색상은 같은 순서입니다(공통 색은 같은 자리).
 *
 *  정렬 — 100장 중에서 상의 색(100) · 하의 색(100) · 상의 종류(70) ·
 *  하의 종류(70)에 담은 제품의 아이템 종류·색(최대 120)을 더해 3장을 골라
 *  순서를 정합니다. 고른 조건에 가장 가까운 3장이 위로 올라옵니다.
 *
 *  사진은 AI로 미리 만들어 둔 저작권 걱정 없는 이미지(samples/lookbooks/)이고,
 *  화면에서는 순서만 바뀝니다. 외국인 스트릿 사진을 긁어오지 않습니다.
 *
 * app.js 를 고치지 않고 붙일 수 있게 따로 둔 파일입니다.
 */
(function () {
  "use strict";

  /* ================================================================ 설정 */
  const STORE_KEY = "worthique_lookbook_v2";
  const LEGACY_KEY = "worthique_lookbook_v1";     // 예전 쇼룸 — 톤만 이어받습니다
  const LEGACY_KEY2 = "worthique_showroom_ai_v1";

  /* samples/ 는 이 스크립트와 같은 폴더 기준 — 앱이 어떤 경로에 올라가도 찾습니다. */
  const SCRIPT_DIR = (function () {
    try {
      const s = document.currentScript;
      if (s && s.src) return s.src.replace(/[^/]*$/, "");
    } catch (e) { /* 무시 */ }
    return "";
  })();

  const LOOK_DIR = "samples/lookbooks/";
  const SLOTS = 3;          // 한 줄에 보여 줄 최대 장수 (조건에 맞는 사진이 1~2장이면 그만큼만)
  const MAX_ITEMS = 2;      // 코디에 담을 수 있는 제품 수

  /* ---- 무료 스트릿 룩북 100장 -------------------------------------------
     AI로 미리 만들어 둔 이미지. 고른 조건과 가까운 3장을 골라 씁니다.
       top / bottom  : 상의·하의 색 (TOP_TONES · BOTTOM_TONES 의 id)
       topType / bottomType : 옷 종류 (TOP_TYPES · BOTTOM_TYPES 의 id)
       bag · shoe · metal   : 사진 속 가방·신발 색, 금속(웜/쿨) 톤 — 보고 적은 값 */
  const LOOKBOOKS = [
    /* ---- 1~18 : 처음 만든 18장 ---- */
    { id: "lb-01", file: "lb-01.jpg",
      top: ["ivory", "olive"], topType: ["jacket", "turtleneck"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "brown", shoe: "black", metal: "warm",
      alt: "올리브 야상에 아이보리 터틀넥, 데님 — 가을 파리 골목",
      desc: "올리브 야상 · 데님 · 브라운 백" },
    { id: "lb-02", file: "lb-02.jpg",
      top: ["beige"], topType: ["jacket", "sweater"],
      bottom: ["black"], bottomType: ["slacks"], bag: "black", shoe: "black", metal: "warm",
      alt: "카멜 롱 코트에 베이지 니트, 블랙 슬랙스 — 출근룩",
      desc: "카멜 코트 · 블랙 슬랙스 · 블랙 백" },
    { id: "lb-03", file: "lb-03.jpg",
      top: ["ivory"], topType: ["jacket"],
      bottom: ["ivory"], bottomType: ["wide"], bag: "ivory", shoe: "ivory", metal: "warm",
      alt: "아이보리 트위드 재킷과 아이보리 와이드 팬츠 — 하객룩",
      desc: "아이보리 수트 · 아이보리 백" },
    { id: "lb-04", file: "lb-04.jpg",
      top: ["black"], topType: ["jacket", "sweater"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "black", shoe: "black", metal: "cool",
      alt: "블랙 블레이저에 블랙 니트, 생지 데님 — 저녁 카페",
      desc: "블랙 블레이저 · 생지 데님 · 블랙 백" },
    { id: "lb-05", file: "lb-05.jpg",
      top: ["grey"], topType: ["jacket"],
      bottom: ["grey"], bottomType: ["wide"], bag: "grey", shoe: "grey", metal: "cool",
      alt: "그레이 캐시미어 코트와 그레이 와이드 팬츠 — 출근룩",
      desc: "그레이 코트 · 그레이 팬츠 · 그레이 백" },
    { id: "lb-06", file: "lb-06.jpg",
      top: ["beige"], topType: ["jacket"],
      bottom: ["black"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "베이지 트렌치코트에 블랙 새틴 스커트 — 데이트",
      desc: "베이지 트렌치 · 블랙 스커트 · 블랙 백" },
    { id: "lb-07", file: "lb-07.jpg",
      top: ["navy"], topType: ["shirt"],
      bottom: ["ivory"], bottomType: ["longskirt"], bag: "ivory", shoe: "beige", metal: "warm",
      alt: "네이비 실크 블라우스와 샴페인 새틴 스커트 — 디너",
      desc: "네이비 블라우스 · 샴페인 스커트 · 아이보리 클러치" },
    { id: "lb-08", file: "lb-08.jpg",
      top: ["black"], topType: ["turtleneck"],
      bottom: ["beige"], bottomType: ["wide"], bag: "black", shoe: "black", metal: "warm",
      alt: "블랙 터틀넥에 카멜 와이드 팬츠 — 갤러리",
      desc: "블랙 터틀넥 · 카멜 팬츠 · 블랙 백" },
    { id: "lb-09", file: "lb-09.jpg",
      top: ["cream"], topType: ["shirt"],
      bottom: ["beige"], bottomType: ["longskirt"], bag: "brown", shoe: "ivory", metal: "warm",
      alt: "크림 블라우스에 카멜 플리츠 스커트 — 가든 웨딩",
      desc: "크림 블라우스 · 카멜 스커트 · 브라운 백" },
    { id: "lb-10", file: "lb-10.jpg",
      top: ["beige"], topType: ["cardigan"],
      bottom: ["denim", "sky"], bottomType: ["jeans"], bag: "brown", shoe: "white", metal: "warm",
      alt: "카멜 니트 카디건에 빈티지 데님 — 주말 마켓",
      desc: "카멜 카디건 · 데님 · 브라운 백" },
    { id: "lb-11", file: "lb-11.jpg",
      top: ["grey"], topType: ["jacket"],
      bottom: ["black"], bottomType: ["slacks"], bag: "black", shoe: "black", metal: "cool",
      alt: "그레이 테일러드 재킷에 블랙 슬랙스 — 도심 저녁",
      desc: "그레이 재킷 · 블랙 슬랙스 · 블랙 백" },
    { id: "lb-12", file: "lb-12.jpg",
      top: ["navy"], topType: ["jacket", "shirt"],
      bottom: ["grey"], bottomType: ["slacks"], bag: "black", shoe: "grey", metal: "cool",
      alt: "네이비 재킷에 블루 셔츠, 그레이 슬랙스 — 출근룩",
      desc: "네이비 재킷 · 그레이 슬랙스 · 블랙 백" },
    { id: "lb-13", file: "lb-13.jpg",
      top: ["olive"], topType: ["shirt"],
      bottom: ["olive"], bottomType: ["wide"], bag: "brown", shoe: "black", metal: "warm",
      alt: "올리브 셔츠에 올리브 카키 와이드 팬츠 — 가을 파리 골목",
      desc: "올리브 셔츠 · 카키 팬츠 · 브라운 백" },
    { id: "lb-14", file: "lb-14.jpg",
      top: ["mocha"], topType: ["jacket"],
      bottom: ["ivory"], bottomType: ["wide"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 스웨이드 재킷에 아이보리 와이드 팬츠 — 밀라노 안뜰",
      desc: "모카 재킷 · 아이보리 팬츠 · 브라운 백" },
    { id: "lb-15", file: "lb-15.jpg",
      top: ["burgundy"], topType: ["shirt"],
      bottom: ["black"], bottomType: ["slacks"], bag: "black", shoe: "black", metal: "warm",
      alt: "버건디 실크 블라우스에 블랙 슬랙스 — 호텔 라운지",
      desc: "버건디 블라우스 · 블랙 슬랙스 · 골드 주얼리" },
    { id: "lb-16", file: "lb-16.jpg",
      top: ["navy"], topType: ["sweater"],
      bottom: ["sky"], bottomType: ["jeans"], bag: "black", shoe: "white", metal: "cool",
      alt: "네이비 니트에 연청 데님, 화이트 스니커즈 — 주말 서점가",
      desc: "네이비 니트 · 연청 데님 · 실버 워치" },
    { id: "lb-17", file: "lb-17.jpg",
      top: ["ivory"], topType: ["shirt"],
      bottom: ["olive"], bottomType: ["wide"], bag: "brown", shoe: "ivory", metal: "warm",
      alt: "아이보리 실크 셔츠에 올리브 카키 와이드 팬츠 — 미술관 계단",
      desc: "아이보리 셔츠 · 카키 팬츠 · 브라운 백" },
    { id: "lb-18", file: "lb-18.jpg",
      top: ["grey"], topType: ["turtleneck"],
      bottom: ["navy"], bottomType: ["slacks"], bag: "black", shoe: "black", metal: "cool",
      alt: "라이트 그레이 터틀넥에 네이비 슬랙스 — 저녁 도심",
      desc: "그레이 터틀넥 · 네이비 슬랙스 · 실버 주얼리" },

    /* ---- 19~48 : 옷 종류·색을 고루 담아 새로 만든 30장 ---- */
    { id: "lb-19", file: "lb-19.jpg",
      top: ["pink"], topType: ["sweater"],
      bottom: ["ivory"], bottomType: ["wide"], bag: "ivory", shoe: "beige", metal: "warm",
      alt: "핑크 캐시미어 니트에 아이보리 와이드 팬츠 — 파리 카페 앞",
      desc: "핑크 니트 · 아이보리 팬츠 · 아이보리 백" },
    { id: "lb-20", file: "lb-20.jpg",
      top: ["sky"], topType: ["shirt"],
      bottom: ["navy"], bottomType: ["slacks"], bag: "black", shoe: "black", metal: "cool",
      alt: "스카이블루 셔츠에 네이비 슬랙스 — 한남동 출근룩",
      desc: "스카이블루 셔츠 · 네이비 슬랙스 · 블랙 백" },
    { id: "lb-21", file: "lb-21.jpg",
      top: ["ivory"], topType: ["tee"],
      bottom: ["black"], bottomType: ["skinny"], bag: "black", shoe: "white", metal: "cool",
      alt: "화이트 티셔츠에 블랙 스키니, 화이트 스니커즈 — 파리 횡단보도",
      desc: "화이트 티셔츠 · 블랙 스키니 · 화이트 스니커즈" },
    { id: "lb-22", file: "lb-22.jpg",
      top: ["burgundy"], topType: ["turtleneck"],
      bottom: ["grey"], bottomType: ["wide"], bag: "brown", shoe: "black", metal: "warm",
      alt: "버건디 목폴라에 그레이 와이드 팬츠 — 밀라노 안뜰",
      desc: "버건디 목폴라 · 그레이 팬츠 · 브라운 백" },
    { id: "lb-23", file: "lb-23.jpg",
      top: ["mocha"], topType: ["cardigan"],
      bottom: ["ivory"], bottomType: ["longskirt"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 가디건에 크림 롱 스커트 — 코펜하겐 거리",
      desc: "모카 가디건 · 크림 롱스커트 · 브라운 백" },
    { id: "lb-24", file: "lb-24.jpg",
      top: ["grey"], topType: ["sweater"],
      bottom: ["sky"], bottomType: ["jeans"], bag: "black", shoe: "white", metal: "cool",
      alt: "그레이 스웨터에 연청 데님, 화이트 스니커즈 — 성수동 골목",
      desc: "그레이 스웨터 · 연청 데님 · 화이트 스니커즈" },
    { id: "lb-25", file: "lb-25.jpg",
      top: ["black", "ivory"], topType: ["jacket", "tee"],
      bottom: ["black"], bottomType: ["skinny"], bag: "black", shoe: "black", metal: "cool",
      alt: "블랙 레더 재킷에 화이트 티, 블랙 스키니 — 런던 거리",
      desc: "블랙 레더 재킷 · 블랙 스키니 · 블랙 백" },
    { id: "lb-26", file: "lb-26.jpg",
      top: ["cream"], topType: ["cardigan"],
      bottom: ["beige"], bottomType: ["wide"], bag: "brown", shoe: "ivory", metal: "warm",
      alt: "크림 니트 가디건에 베이지 와이드 팬츠 — 파리 발코니",
      desc: "크림 가디건 · 베이지 팬츠 · 브라운 백" },
    { id: "lb-27", file: "lb-27.jpg",
      top: ["navy"], topType: ["turtleneck"],
      bottom: ["ivory"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "네이비 목폴라에 크림 플리츠 롱 스커트 — 파리 거리",
      desc: "네이비 목폴라 · 크림 롱스커트 · 블랙 백" },
    { id: "lb-28", file: "lb-28.jpg",
      top: ["red"], topType: ["sweater"],
      bottom: ["black"], bottomType: ["wide"], bag: "black", shoe: "black", metal: "warm",
      alt: "레드 니트에 블랙 와이드 팬츠 — 서울 돌담길",
      desc: "레드 니트 · 블랙 와이드 팬츠 · 블랙 백" },
    { id: "lb-29", file: "lb-29.jpg",
      top: ["olive"], topType: ["cardigan"],
      bottom: ["ivory"], bottomType: ["jeans", "wide"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "올리브 가디건에 화이트 와이드 데님 — 파리 센강",
      desc: "올리브 가디건 · 화이트 데님 · 브라운 백" },
    { id: "lb-30", file: "lb-30.jpg",
      top: ["sky"], topType: ["sweater"],
      bottom: ["ivory"], bottomType: ["wide"], bag: "ivory", shoe: "ivory", metal: "cool",
      alt: "스카이블루 니트에 화이트 와이드 팬츠 — 삼청동 돌담",
      desc: "스카이블루 니트 · 화이트 팬츠 · 아이보리 백" },
    { id: "lb-31", file: "lb-31.jpg",
      top: ["beige", "ivory"], topType: ["jacket", "tee"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "베이지 블레이저에 화이트 티, 데님 — 밀라노 횡단보도",
      desc: "베이지 블레이저 · 데님 · 브라운 백" },
    { id: "lb-32", file: "lb-32.jpg",
      top: ["black"], topType: ["turtleneck"],
      bottom: ["burgundy"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "블랙 목폴라에 버건디 새틴 롱 스커트 — 파리 호텔 로비",
      desc: "블랙 목폴라 · 버건디 롱스커트 · 블랙 백" },
    { id: "lb-33", file: "lb-33.jpg",
      top: ["pink"], topType: ["shirt"],
      bottom: ["grey"], bottomType: ["wide"], bag: "ivory", shoe: "grey", metal: "warm",
      alt: "핑크 실크 셔츠에 그레이 와이드 팬츠 — 압구정 거리",
      desc: "핑크 셔츠 · 그레이 팬츠 · 아이보리 백" },
    { id: "lb-34", file: "lb-34.jpg",
      top: ["ivory"], topType: ["sweater"],
      bottom: ["mocha"], bottomType: ["wide"], bag: "brown", shoe: "brown", metal: "warm",
      alt: "아이보리 케이블 니트에 모카 와이드 팬츠 — 밀라노 안뜰",
      desc: "아이보리 니트 · 모카 팬츠 · 브라운 백" },
    { id: "lb-35", file: "lb-35.jpg",
      top: ["cream"], topType: ["jacket"],
      bottom: ["ivory"], bottomType: ["slacks"], bag: "ivory", shoe: "beige", metal: "warm",
      alt: "크림 트렌치코트에 아이보리 슬랙스 — 파리 거리",
      desc: "크림 트렌치 · 아이보리 슬랙스 · 아이보리 백" },
    { id: "lb-36", file: "lb-36.jpg",
      top: ["black"], topType: ["shirt"],
      bottom: ["sky"], bottomType: ["skinny"], bag: "black", shoe: "black", metal: "cool",
      alt: "블랙 오버셔츠에 연청 스키니 — 서울 카페 거리",
      desc: "블랙 셔츠 · 연청 스키니 · 블랙 백" },
    { id: "lb-37", file: "lb-37.jpg",
      top: ["grey"], topType: ["jacket"],
      bottom: ["black"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "그레이 울 코트에 블랙 숏스커트, 블랙 타이츠 — 파리 저녁",
      desc: "그레이 코트 · 블랙 숏스커트 · 블랙 부츠" },
    { id: "lb-38", file: "lb-38.jpg",
      top: ["navy", "ivory"], topType: ["jacket", "shirt"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "black", shoe: "black", metal: "cool",
      alt: "네이비 블레이저에 화이트 셔츠, 데님 — 서울 골목",
      desc: "네이비 블레이저 · 화이트 셔츠 · 데님" },
    { id: "lb-39", file: "lb-39.jpg",
      top: ["beige"], topType: ["sweater"],
      bottom: ["black"], bottomType: ["longskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "카멜 니트에 블랙 롱 스커트 — 파리 골목",
      desc: "카멜 니트 · 블랙 롱스커트 · 브라운 백" },
    { id: "lb-40", file: "lb-40.jpg",
      top: ["mocha"], topType: ["sweater"],
      bottom: ["ivory"], bottomType: ["slacks"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 니트에 크림 슬랙스 — 서울 골목",
      desc: "모카 니트 · 크림 슬랙스 · 브라운 백" },
    { id: "lb-41", file: "lb-41.jpg",
      top: ["ivory"], topType: ["shirt"],
      bottom: ["black"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "화이트 블라우스에 블랙 숏스커트 — 서울 부티크 앞",
      desc: "화이트 블라우스 · 블랙 숏스커트 · 블랙 백" },
    { id: "lb-42", file: "lb-42.jpg",
      top: ["burgundy"], topType: ["cardigan"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "black", shoe: "black", metal: "warm",
      alt: "버건디 가디건에 데님 — 코펜하겐 거리",
      desc: "버건디 가디건 · 데님 · 블랙 백" },
    { id: "lb-43", file: "lb-43.jpg",
      top: ["grey"], topType: ["turtleneck"],
      bottom: ["ivory"], bottomType: ["wide"], bag: "black", shoe: "ivory", metal: "cool",
      alt: "그레이 목폴라에 화이트 와이드 팬츠 — 코펜하겐 거리",
      desc: "그레이 목폴라 · 화이트 팬츠 · 블랙 백" },
    { id: "lb-44", file: "lb-44.jpg",
      top: ["black"], topType: ["cardigan"],
      bottom: ["ivory"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "블랙 가디건에 크림 플리츠 롱 스커트 — 파리 서점가",
      desc: "블랙 가디건 · 크림 롱스커트 · 블랙 백" },
    { id: "lb-45", file: "lb-45.jpg",
      top: ["red"], topType: ["shirt"],
      bottom: ["black"], bottomType: ["slacks"], bag: "black", shoe: "black", metal: "warm",
      alt: "레드 실크 블라우스에 블랙 슬랙스 — 서울 저녁",
      desc: "레드 블라우스 · 블랙 슬랙스 · 블랙 백" },
    { id: "lb-46", file: "lb-46.jpg",
      top: ["cream"], topType: ["sweater"],
      bottom: ["olive"], bottomType: ["skinny"], bag: "brown", shoe: "black", metal: "warm",
      alt: "크림 니트에 올리브 스키니 — 런던 거리",
      desc: "크림 니트 · 올리브 스키니 · 브라운 백" },
    { id: "lb-47", file: "lb-47.jpg",
      top: ["pink"], topType: ["turtleneck"],
      bottom: ["ivory"], bottomType: ["slacks"], bag: "ivory", shoe: "beige", metal: "warm",
      alt: "핑크 목폴라에 아이보리 슬랙스 — 서울 골목",
      desc: "핑크 목폴라 · 아이보리 슬랙스 · 아이보리 백" },
    { id: "lb-48", file: "lb-48.jpg",
      top: ["navy"], topType: ["sweater"],
      bottom: ["grey"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "네이비 스웨터에 그레이 숏스커트, 블랙 타이츠 — 파리 거리",
      desc: "네이비 스웨터 · 그레이 숏스커트 · 블랙 백" },
    /* ---- 49~100 : 빈 조합을 채운 52장 — 스키니·숏스커트·롱스커트,
       모카·버건디·올리브·스카이블루·로즈·레드·연청, 티셔츠·가디건 보강 ---- */
    { id: "lb-49", file: "lb-49.jpg",
      top: ["sky"], topType: ["sweater"],
      bottom: ["mocha"], bottomType: ["wide"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "스카이블루 니트에 모카 와이드 팬츠 — 코펜하겐 운하",
      desc: "스카이블루 니트 · 모카 팬츠 · 브라운 백" },
    { id: "lb-50", file: "lb-50.jpg",
      top: ["burgundy"], topType: ["cardigan"],
      bottom: ["sky"], bottomType: ["skinny"], bag: "black", shoe: "black", metal: "warm",
      alt: "버건디 가디건에 연청 스키니 — 런던 메즈 골목",
      desc: "버건디 가디건 · 연청 스키니 · 블랙 백" },
    { id: "lb-51", file: "lb-51.jpg",
      top: ["mocha"], topType: ["jacket"],
      bottom: ["ivory"], bottomType: ["skinny"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 스웨이드 재킷에 화이트 스키니 — 밀라노 브레라 안뜰",
      desc: "모카 재킷 · 화이트 스키니 · 브라운 백" },
    { id: "lb-52", file: "lb-52.jpg",
      top: ["olive"], topType: ["tee"],
      bottom: ["beige"], bottomType: ["shortskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "올리브 티셔츠에 베이지 숏스커트 — 바르셀로나 고딕 지구",
      desc: "올리브 티 · 베이지 숏스커트 · 브라운 백" },
    { id: "lb-53", file: "lb-53.jpg",
      top: ["sky"], topType: ["turtleneck"],
      bottom: ["ivory"], bottomType: ["skinny"], bag: "ivory", shoe: "ivory", metal: "cool",
      alt: "스카이블루 목폴라에 화이트 스키니 — 취리히 노면전차 정류장",
      desc: "스카이블루 목폴라 · 화이트 스키니 · 아이보리 백" },
    { id: "lb-54", file: "lb-54.jpg",
      top: ["pink"], topType: ["tee"],
      bottom: ["navy"], bottomType: ["longskirt"], bag: "ivory", shoe: "beige", metal: "warm",
      alt: "로즈핑크 티셔츠에 네이비 롱스커트 — 서울 북촌 한옥 골목",
      desc: "핑크 티 · 네이비 롱스커트 · 아이보리 백" },
    { id: "lb-55", file: "lb-55.jpg",
      top: ["red"], topType: ["turtleneck"],
      bottom: ["black"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "레드 목폴라에 블랙 숏스커트 — 파리 저녁 상점가",
      desc: "레드 목폴라 · 블랙 숏스커트 · 블랙 백" },
    { id: "lb-56", file: "lb-56.jpg",
      top: ["cream"], topType: ["shirt"],
      bottom: ["burgundy"], bottomType: ["longskirt"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "크림 실크 셔츠에 버건디 롱스커트 — 빈 서점가",
      desc: "크림 셔츠 · 버건디 롱스커트 · 브라운 백" },
    { id: "lb-57", file: "lb-57.jpg",
      top: ["olive"], topType: ["turtleneck"],
      bottom: ["beige"], bottomType: ["shortskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "올리브 목폴라에 베이지 숏스커트 — 암스테르담 운하 다리",
      desc: "올리브 목폴라 · 베이지 숏스커트 · 브라운 백" },
    { id: "lb-58", file: "lb-58.jpg",
      top: ["mocha"], topType: ["sweater"],
      bottom: ["ivory"], bottomType: ["longskirt"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 케이블 니트에 아이보리 롱스커트 — 파리 센강 부키니스트",
      desc: "모카 니트 · 아이보리 롱스커트 · 브라운 백" },
    { id: "lb-59", file: "lb-59.jpg",
      top: ["burgundy"], topType: ["shirt"],
      bottom: ["black"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "버건디 실크 셔츠에 블랙 롱스커트 — 런던 사우스뱅크",
      desc: "버건디 셔츠 · 블랙 롱스커트 · 블랙 백" },
    { id: "lb-60", file: "lb-60.jpg",
      top: ["sky"], topType: ["tee"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "ivory", shoe: "white", metal: "cool",
      alt: "스카이블루 티셔츠에 데님 — 파리 튈르리 정원",
      desc: "스카이 티 · 데님 · 아이보리 백" },
    { id: "lb-61", file: "lb-61.jpg",
      top: ["pink"], topType: ["cardigan"],
      bottom: ["ivory"], bottomType: ["skinny"], bag: "ivory", shoe: "ivory", metal: "warm",
      alt: "핑크 가디건에 화이트 스키니 — 코펜하겐 디자인 거리",
      desc: "핑크 가디건 · 화이트 스키니 · 아이보리 백" },
    { id: "lb-62", file: "lb-62.jpg",
      top: ["beige"], topType: ["jacket"],
      bottom: ["beige"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "베이지 트렌치코트에 베이지 숏스커트 — 밀라노 패션 거리",
      desc: "베이지 트렌치 · 베이지 숏스커트 · 블랙 백" },
    { id: "lb-63", file: "lb-63.jpg",
      top: ["mocha"], topType: ["tee"],
      bottom: ["beige"], bottomType: ["slacks"], bag: "brown", shoe: "black", metal: "warm",
      alt: "모카 티셔츠에 베이지 슬랙스 — 리스본 알파마 골목",
      desc: "모카 티 · 베이지 슬랙스 · 브라운 백" },
    { id: "lb-64", file: "lb-64.jpg",
      top: ["red"], topType: ["sweater"],
      bottom: ["sky"], bottomType: ["jeans"], bag: "black", shoe: "black", metal: "warm",
      alt: "레드 니트에 연청 데님 — 코펜하겐 항구",
      desc: "레드 니트 · 연청 데님 · 블랙 백" },
    { id: "lb-65", file: "lb-65.jpg",
      top: ["cream"], topType: ["cardigan"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "brown", shoe: "white", metal: "warm",
      alt: "크림 케이블 가디건에 데님 — 더블린 조지아 문 거리",
      desc: "크림 가디건 · 데님 · 브라운 백" },
    { id: "lb-66", file: "lb-66.jpg",
      top: ["olive"], topType: ["tee"],
      bottom: ["burgundy"], bottomType: ["longskirt"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "올리브 티셔츠에 버건디 롱스커트 — 로마 트라스테베레",
      desc: "올리브 티 · 버건디 롱스커트 · 브라운 백" },
    { id: "lb-67", file: "lb-67.jpg",
      top: ["burgundy"], topType: ["sweater"],
      bottom: ["ivory"], bottomType: ["wide"], bag: "ivory", shoe: "beige", metal: "warm",
      alt: "버건디 니트에 아이보리 와이드 팬츠 — 파리 몽마르트르 계단",
      desc: "버건디 니트 · 아이보리 팬츠 · 아이보리 백" },
    { id: "lb-68", file: "lb-68.jpg",
      top: ["sky"], topType: ["cardigan"],
      bottom: ["sky"], bottomType: ["jeans"], bag: "ivory", shoe: "white", metal: "cool",
      alt: "스카이블루 가디건에 연청 데님 — 코펜하겐 호수",
      desc: "스카이 가디건 · 연청 데님 · 아이보리 백" },
    { id: "lb-69", file: "lb-69.jpg",
      top: ["beige"], topType: ["turtleneck"],
      bottom: ["navy"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "베이지 목폴라에 네이비 숏스커트 — 헬싱키 에스플라나디",
      desc: "베이지 목폴라 · 네이비 숏스커트 · 블랙 백" },
    { id: "lb-70", file: "lb-70.jpg",
      top: ["mocha"], topType: ["cardigan"],
      bottom: ["denim"], bottomType: ["jeans"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 롱 가디건에 데님 — 앤트워프 카페 테라스",
      desc: "모카 가디건 · 데님 · 브라운 백" },
    { id: "lb-71", file: "lb-71.jpg",
      top: ["pink"], topType: ["sweater"],
      bottom: ["mocha"], bottomType: ["shortskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "핑크 니트에 모카 숏스커트 — 스톡홀름 구시가지",
      desc: "핑크 니트 · 모카 숏스커트 · 브라운 백" },
    { id: "lb-72", file: "lb-72.jpg",
      top: ["olive"], topType: ["cardigan"],
      bottom: ["navy"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "올리브 가디건에 네이비 롱스커트 — 오슬로 항만",
      desc: "올리브 가디건 · 네이비 롱스커트 · 블랙 백" },
    { id: "lb-73", file: "lb-73.jpg",
      top: ["red"], topType: ["shirt"],
      bottom: ["ivory"], bottomType: ["longskirt"], bag: "ivory", shoe: "beige", metal: "warm",
      alt: "레드 실크 셔츠에 아이보리 롱스커트 — 포르투 강변",
      desc: "레드 셔츠 · 아이보리 롱스커트 · 아이보리 백" },
    { id: "lb-74", file: "lb-74.jpg",
      top: ["sky"], topType: ["tee"],
      bottom: ["mocha"], bottomType: ["shortskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "스카이블루 티셔츠에 모카 숏스커트 — 세비야 골목",
      desc: "스카이 티 · 모카 숏스커트 · 브라운 백" },
    { id: "lb-75", file: "lb-75.jpg",
      top: ["black"], topType: ["turtleneck"],
      bottom: ["olive"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "블랙 목폴라에 올리브 숏스커트 — 바르샤바 구시가지",
      desc: "블랙 목폴라 · 올리브 숏스커트 · 블랙 백" },
    { id: "lb-76", file: "lb-76.jpg",
      top: ["cream"], topType: ["sweater"],
      bottom: ["ivory"], bottomType: ["slacks"], bag: "ivory", shoe: "ivory", metal: "warm",
      alt: "크림 케이블 니트에 화이트 슬랙스 — 파리 비비엔 갤러리",
      desc: "크림 니트 · 화이트 슬랙스 · 아이보리 백" },
    { id: "lb-77", file: "lb-77.jpg",
      top: ["mocha"], topType: ["shirt"],
      bottom: ["beige"], bottomType: ["slacks"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "모카 실크 셔츠에 베이지 슬랙스 — 마드리드 살라망카",
      desc: "모카 셔츠 · 베이지 슬랙스 · 브라운 백" },
    { id: "lb-78", file: "lb-78.jpg",
      top: ["burgundy"], topType: ["turtleneck"],
      bottom: ["black"], bottomType: ["skinny"], bag: "black", shoe: "black", metal: "cool",
      alt: "버건디 목폴라에 블랙 스키니 — 에든버러 골목",
      desc: "버건디 목폴라 · 블랙 스키니 · 블랙 백" },
    { id: "lb-79", file: "lb-79.jpg",
      top: ["grey"], topType: ["shirt", "jacket"],
      bottom: ["navy"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "그레이 울 셔츠재킷에 네이비 롱스커트 — 헨트 거리",
      desc: "그레이 셔츠재킷 · 네이비 롱스커트 · 블랙 백" },
    { id: "lb-80", file: "lb-80.jpg",
      top: ["pink"], topType: ["shirt"],
      bottom: ["burgundy"], bottomType: ["jeans"], bag: "black", shoe: "black", metal: "warm",
      alt: "핑크 셔츠에 버건디 데님 — 베를린 크로이츠베르크",
      desc: "핑크 셔츠 · 버건디 데님 · 블랙 백" },
    { id: "lb-81", file: "lb-81.jpg",
      top: ["olive", "cream"], topType: ["jacket", "tee"],
      bottom: ["denim"], bottomType: ["skinny"], bag: "brown", shoe: "white", metal: "warm",
      alt: "올리브 유틸리티 재킷에 크림 티, 데님 스키니 — 코펜하겐",
      desc: "올리브 재킷 · 데님 스키니 · 브라운 백" },
    { id: "lb-82", file: "lb-82.jpg",
      top: ["red"], topType: ["cardigan"],
      bottom: ["mocha"], bottomType: ["skinny"], bag: "brown", shoe: "black", metal: "warm",
      alt: "레드 가디건에 모카 스키니 — 니스 해변 산책로",
      desc: "레드 가디건 · 모카 스키니 · 브라운 백" },
    { id: "lb-83", file: "lb-83.jpg",
      top: ["navy"], topType: ["cardigan"],
      bottom: ["grey"], bottomType: ["longskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "네이비 가디건에 그레이 롱스커트 — 베르겐 부두",
      desc: "네이비 가디건 · 그레이 롱스커트 · 블랙 백" },
    { id: "lb-84", file: "lb-84.jpg",
      top: ["mocha"], topType: ["turtleneck"],
      bottom: ["burgundy"], bottomType: ["shortskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "모카 목폴라에 버건디 숏스커트 — 오르후스 거리",
      desc: "모카 목폴라 · 버건디 숏스커트 · 브라운 백" },
    { id: "lb-85", file: "lb-85.jpg",
      top: ["beige"], topType: ["tee"],
      bottom: ["ivory"], bottomType: ["skinny"], bag: "ivory", shoe: "ivory", metal: "warm",
      alt: "베이지 새틴 티에 화이트 스키니 — 마드리드 레티로 공원",
      desc: "베이지 티 · 화이트 스키니 · 아이보리 백" },
    { id: "lb-86", file: "lb-86.jpg",
      top: ["burgundy"], topType: ["tee"],
      bottom: ["olive"], bottomType: ["shortskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "버건디 티셔츠에 올리브 숏스커트 — 리스본 전차 거리",
      desc: "버건디 티 · 올리브 숏스커트 · 브라운 백" },
    { id: "lb-87", file: "lb-87.jpg",
      top: ["black"], topType: ["cardigan"],
      bottom: ["beige"], bottomType: ["wide"], bag: "black", shoe: "black", metal: "warm",
      alt: "블랙 가디건에 베이지 와이드 팬츠 — 파리 마레",
      desc: "블랙 가디건 · 베이지 팬츠 · 블랙 백" },
    { id: "lb-88", file: "lb-88.jpg",
      top: ["sky", "ivory"], topType: ["jacket", "turtleneck"],
      bottom: ["ivory"], bottomType: ["slacks"], bag: "ivory", shoe: "ivory", metal: "cool",
      alt: "스카이블루 코트에 아이보리 목폴라, 아이보리 슬랙스 — 헬싱키 눈길",
      desc: "스카이 코트 · 아이보리 슬랙스 · 아이보리 백" },
    { id: "lb-89", file: "lb-89.jpg",
      top: ["cream"], topType: ["tee"],
      bottom: ["olive"], bottomType: ["jeans"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "크림 티셔츠에 올리브 데님 — 런던 노팅힐 파스텔 거리",
      desc: "크림 티 · 올리브 데님 · 브라운 백" },
    { id: "lb-90", file: "lb-90.jpg",
      top: ["grey"], topType: ["cardigan"],
      bottom: ["grey"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "cool",
      alt: "그레이 가디건에 그레이 숏스커트 — 코펜하겐 골목",
      desc: "그레이 가디건 · 그레이 숏스커트 · 블랙 백" },
    { id: "lb-91", file: "lb-91.jpg",
      top: ["olive"], topType: ["sweater"],
      bottom: ["grey"], bottomType: ["longskirt"], bag: "brown", shoe: "black", metal: "warm",
      alt: "올리브 니트에 그레이 롱스커트 — 스톡홀름 거리",
      desc: "올리브 니트 · 그레이 롱스커트 · 브라운 백" },
    { id: "lb-92", file: "lb-92.jpg",
      top: ["ivory"], topType: ["jacket", "shirt"],
      bottom: ["navy"], bottomType: ["jeans"], bag: "black", shoe: "black", metal: "cool",
      alt: "아이보리 블레이저에 화이트 셔츠, 네이비 데님 — 파리 오페라 앞",
      desc: "아이보리 블레이저 · 네이비 데님 · 블랙 백" },
    { id: "lb-93", file: "lb-93.jpg",
      top: ["pink"], topType: ["jacket"],
      bottom: ["burgundy"], bottomType: ["shortskirt"], bag: "black", shoe: "black", metal: "warm",
      alt: "로즈핑크 코트에 버건디 숏스커트 — 서울 성수동",
      desc: "핑크 코트 · 버건디 숏스커트 · 블랙 백" },
    { id: "lb-94", file: "lb-94.jpg",
      top: ["navy"], topType: ["shirt"],
      bottom: ["mocha"], bottomType: ["jeans"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "네이비 실크 셔츠에 모카 데님 — 토리노 아케이드",
      desc: "네이비 셔츠 · 모카 데님 · 브라운 백" },
    { id: "lb-95", file: "lb-95.jpg",
      top: ["mocha", "cream"], topType: ["jacket", "turtleneck"],
      bottom: ["grey"], bottomType: ["slacks"], bag: "brown", shoe: "black", metal: "warm",
      alt: "모카 시어링 재킷에 크림 목폴라, 그레이 슬랙스 — 제네바 호수",
      desc: "모카 시어링 · 그레이 슬랙스 · 브라운 백" },
    { id: "lb-96", file: "lb-96.jpg",
      top: ["red"], topType: ["jacket"],
      bottom: ["navy"], bottomType: ["slacks"], bag: "black", shoe: "black", metal: "warm",
      alt: "레드 코트에 네이비 슬랙스 — 파리 팔레 루아얄",
      desc: "레드 코트 · 네이비 슬랙스 · 블랙 백" },
    { id: "lb-97", file: "lb-97.jpg",
      top: ["beige"], topType: ["cardigan"],
      bottom: ["olive"], bottomType: ["slacks"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "베이지 가디건에 올리브 슬랙스 — 코펜하겐 거리",
      desc: "베이지 가디건 · 올리브 슬랙스 · 브라운 백" },
    { id: "lb-98", file: "lb-98.jpg",
      top: ["grey"], topType: ["tee"],
      bottom: ["navy"], bottomType: ["skinny"], bag: "black", shoe: "black", metal: "cool",
      alt: "그레이 티셔츠에 네이비 스키니 — 헬싱키 거리",
      desc: "그레이 티 · 네이비 스키니 · 블랙 백" },
    { id: "lb-99", file: "lb-99.jpg",
      top: ["black"], topType: ["tee", "jacket"],
      bottom: ["mocha"], bottomType: ["jeans"], bag: "black", shoe: "black", metal: "cool",
      alt: "블랙 티에 블랙 레더 재킷, 모카 데님 — 파리 밤거리",
      desc: "블랙 레더 재킷 · 모카 데님 · 블랙 백" },
    { id: "lb-100", file: "lb-100.jpg",
      top: ["ivory"], topType: ["sweater"],
      bottom: ["burgundy"], bottomType: ["skinny"], bag: "brown", shoe: "beige", metal: "warm",
      alt: "아이보리 니트에 버건디 스키니 — 오슬로 거리",
      desc: "아이보리 니트 · 버건디 스키니 · 브라운 백" }

  ];

  /* ---- 색상 13 (상의·하의 공통) — 위아래 1:1 같은 순서 ------------------
     ※ 두 색상표는 **같은 13색을 같은 순서로** 씁니다. 한쪽에 색을 더하거나 빼면
        반드시 다른 쪽도 같이 고쳐 주세요 (지선님 요청: 위아래 1:1 정렬).
        아이보리·화이트 → 크림·오트밀 → 베이지·카멜 → 모카·브라운 → 블랙·차콜
        → 그레이 → 네이비 → 올리브·카키 → 버건디 → 스카이블루 → 데님·인디고
        → 로즈·핑크 → 레드
     · 하의의 스카이블루는 예전 `연청`(lightdenim) 사진과 같은 자리입니다.
     · 하의의 데님·인디고는 생지·진청 데님 사진입니다. */
  const TONES = [
    { id: "ivory", name: "아이보리·화이트", chip: "#F2ECDF", ring: "#D6CCB8" },
    { id: "cream", name: "크림·오트밀", chip: "#EADFC8", ring: "#D2C4A6" },
    { id: "beige", name: "베이지·카멜", chip: "#C6A379", ring: "#A98357" },
    { id: "mocha", name: "모카·브라운", chip: "#8B6A4E", ring: "#6E5140" },
    { id: "black", name: "블랙·차콜", chip: "#26262A", ring: "#4A4A50" },
    { id: "grey", name: "그레이", chip: "#B7BCC1", ring: "#969CA2" },
    { id: "navy", name: "네이비", chip: "#2E3A52", ring: "#44506B" },
    { id: "olive", name: "올리브·카키", chip: "#6E7048", ring: "#565839" },
    { id: "burgundy", name: "버건디·와인", chip: "#6E2A35", ring: "#55202A" },
    { id: "sky", name: "스카이블루", chip: "#A6C4DC", ring: "#87A8C4" },
    { id: "denim", name: "데님·인디고", chip: "#3C5372", ring: "#2C3E58" },
    { id: "pink", name: "로즈·핑크", chip: "#D9A0A6", ring: "#BE858B" },
    { id: "red", name: "레드", chip: "#A8342F", ring: "#8B2723" }
  ];
  const TOP_TONES = TONES;
  const BOTTOM_TONES = TONES;

  /* ---- 상의 종류 (6) --------------------------------------------------- */
  const TOP_TYPES = [
    { id: "sweater", name: "니트·스웨터" },
    { id: "shirt", name: "셔츠·블라우스" },
    { id: "turtleneck", name: "목폴라" },
    { id: "cardigan", name: "가디건" },
    { id: "jacket", name: "자켓·코트" },
    { id: "tee", name: "티셔츠" }
  ];

  /* ---- 하의 종류 (6) --------------------------------------------------- */
  const BOTTOM_TYPES = [
    { id: "jeans", name: "청바지" },
    { id: "skinny", name: "스키니" },
    { id: "wide", name: "와이드" },
    { id: "slacks", name: "슬랙스" },
    { id: "longskirt", name: "롱스커트" },
    { id: "shortskirt", name: "숏스커트" }
  ];

  /* ---- 구글 이미지 검색용 영문 키워드 ---------------------------------- */
  const TOP_TONE_EN = {
    ivory: "ivory white", cream: "cream oatmeal", beige: "camel beige", mocha: "mocha brown",
    black: "black", grey: "grey", navy: "navy", olive: "olive khaki",
    burgundy: "burgundy", sky: "sky blue", denim: "denim indigo", pink: "rose pink", red: "red"
  };
  /* 하의는 옷 이름이 뒤에 붙어도 자연스럽게 읽히도록 색 표현을 다듬었습니다.
     (예: "light wash denim" + "straight jeans") */
  const BOTTOM_TONE_EN = {
    ivory: "ivory white", cream: "cream oatmeal", beige: "beige camel", mocha: "mocha brown",
    black: "black", grey: "grey", navy: "navy", olive: "olive khaki",
    burgundy: "burgundy", sky: "light blue", denim: "blue denim", pink: "rose pink", red: "red"
  };
  const TOP_TYPE_EN = {
    sweater: "knit sweater", shirt: "shirt", turtleneck: "turtleneck",
    cardigan: "knit cardigan", jacket: "tailored jacket", tee: "t-shirt"
  };
  const BOTTOM_TYPE_EN = {
    jeans: "straight jeans", skinny: "skinny jeans", wide: "wide leg trousers",
    slacks: "tailored slacks", longskirt: "midi skirt", shortskirt: "mini skirt"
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
    navy: "navy", gold: "gold", silver: "silver", burgundy: "burgundy", red: "red",
    pink: "pink", olive: "olive", green: "green"
  };
  const TYPE_LABEL = {};
  const TYPE_EN = {};
  TYPE_RULES.forEach((t) => { TYPE_LABEL[t.id] = t.ko; TYPE_EN[t.id] = t.en; });

  /* ---- 정렬 가중치 --------------------------------------------------------
     같은 계열(아이보리↔크림, 블랙↔그레이 …)은 조금만 더해 가까운 순서를 만듭니다.
     그래서 룩북에 그 색 사진이 꼭 없더라도(예: 하의 로즈·핑크) 비슷한 톤의
     코디가 먼저 나옵니다. NEAR 은톤(계열)이 서로 가까운 짝입니다. */
  const TOP_FAMILY = {
    ivory: "light", cream: "light", beige: "warm", mocha: "warm",
    black: "dark", grey: "neutral", navy: "cool", sky: "cool", denim: "cool",
    olive: "earthy", burgundy: "deep", pink: "soft", red: "vivid"
  };
  const BOTTOM_FAMILY = {
    black: "dark", denim: "blue", sky: "blue", ivory: "light", cream: "light",
    beige: "warm", mocha: "warm", grey: "neutral", navy: "cool",
    olive: "earthy", burgundy: "deep", pink: "soft", red: "vivid"
  };
  /* 계열끼리 살짝만 닿는 짝 — 정확한 색(+100)이 늘 먼저이고, 그 다음 순서에만 씁니다. */
  const FAMILY_NEAR = {
    light: ["light", "soft"],
    soft: ["soft", "light", "warm"],
    warm: ["warm", "light", "soft", "deep"],
    neutral: ["neutral", "dark", "light"],
    dark: ["dark", "neutral"],
    cool: ["cool", "blue"],
    blue: ["blue", "cool"],
    earthy: ["earthy", "deep"],
    deep: ["deep", "vivid", "warm", "earthy"],
    vivid: ["vivid", "deep"]
  };
  function nearFamily(fam, target) {
    if (!fam || !target) return false;
    if (fam === target) return true;
    return (FAMILY_NEAR[target] || [target]).indexOf(fam) >= 0;
  }
  const COLOR_FAMILY = {
    black: "dark", grey: "neutral", ivory: "light", beige: "warm", brown: "warm",
    navy: "cool", gold: "warm", silver: "cool", burgundy: "deep", red: "vivid",
    pink: "soft", olive: "earthy", green: "earthy"
  };
  const BAG_FAMILY = { black: "dark", brown: "warm", ivory: "light", grey: "neutral" };
  const SHOE_FAMILY = { black: "dark", ivory: "light", white: "light", grey: "neutral", beige: "warm" };

  const W_TONE = 100;       // 고른 색과 사진 속 색이 같을 때
  const W_TONE_FAMILY = 18; // 같은 계열일 때
  const W_TYPE = 100;       // 고른 옷 종류가 사진에 있을 때
  const W_PAIR = 40;        // 같은 옷의 색과 종류가 함께 맞을 때 (예: 핑크 니트)
  const PRODUCT_CAP = 120;  // 제품이 정렬에 더할 수 있는 최대 점수 (조건을 덮지 않게)

  /* ================================================================ 상태 */
  const settings = {
    topTone: "ivory",
    bottomTone: "denim",
    topType: "all",
    bottomType: "all",
    lookOrder: []          // 코디에 담은 제품 id (0~2점)
  };

  const ui = {
    built: false, el: {}
  };

  const colorCache = new Map();   // 제품 사진에서 읽은 색 (한 번만 계산)

  /* ================================================================ 저장 */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORE_KEY) ||
        localStorage.getItem(LEGACY_KEY) ||
        localStorage.getItem(LEGACY_KEY2);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return;
      /* 예전 저장값(하의 화이트·연청)은 같은 자리의 새 색으로 이어받습니다. */
      const OLD_BOTTOM = { white: "ivory", lightdenim: "sky" };
      const savedBottom = OLD_BOTTOM[o.bottomTone] || o.bottomTone;
      if (TOP_TONES.some((t) => t.id === o.topTone)) settings.topTone = o.topTone;
      if (BOTTOM_TONES.some((t) => t.id === savedBottom)) settings.bottomTone = savedBottom;
      if (o.topType === "all" || TOP_TYPES.some((t) => t.id === o.topType)) settings.topType = o.topType;
      if (o.bottomType === "all" || BOTTOM_TYPES.some((t) => t.id === o.bottomType)) settings.bottomType = o.bottomType;
      if (Array.isArray(o.lookOrder)) settings.lookOrder = o.lookOrder.filter((x) => typeof x === "string");
    } catch (e) { /* 깨진 값이면 기본값으로 */ }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        topTone: settings.topTone,
        bottomTone: settings.bottomTone,
        topType: settings.topType,
        bottomType: settings.bottomType,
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

  /* 룩북 탭이 화면에 떠 있는지 */
  function isVisible() {
    const pane = document.getElementById("tab-showroom");
    return !!(pane && pane.classList.contains("active"));
  }

  function toneName(list, id) {
    const t = list.find((x) => x.id === id);
    return t ? t.name : "";
  }

  function typeName(list, id) {
    if (!id || id === "all") return "";
    const t = list.find((x) => x.id === id);
    return t ? t.name : "";
  }

  function lookbookUrl(lk) {
    return SCRIPT_DIR + LOOK_DIR + lk.file;
  }

  /* ======================================================== 제품 → 키워드 */
  /* 카탈로그에서 같은 브랜드·제품명을 찾아 영문 모델명을 가져옵니다.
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
    /* 정확히 같은 이름을 먼저, 그다음 앞뒤가 겹치는 이름 */
    let loose = null;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || normKey(c.brand) !== brand || !c.name) continue;
      const cn = normKey(c.name);
      if (cn === name) return c;
      if (!loose && (cn.indexOf(name) >= 0 || name.indexOf(cn) >= 0)) loose = c;
    }
    return loose;
  }

  /* 카탈로그에 없는 제품 — 흔한 모델 이름만 영문으로 바꿔 줍니다.
     ("샤넬백" 대신 "Chanel Classic Flap" 처럼 구체적으로 검색되게) */
  /* 띄어쓰기를 지운 이름으로 비교합니다 ("클래식미디움" = "클래식 미디움"). */
  const MODEL_HINTS = [
    { name: /클래식|11\.12/, brand: /샤넬|chanel/, en: "Chanel Classic Flap" },
    { name: /보이/, brand: /샤넬|chanel/, en: "Chanel Boy Bag" },
    { name: /19백|chanel19/, brand: /샤넬|chanel/, en: "Chanel 19 Bag" },
    { name: /버킨/, brand: /에르메스|hermes/, en: "Hermes Birkin" },
    { name: /켈리/, brand: /에르메스|hermes/, en: "Hermes Kelly" },
    { name: /피코탄/, brand: /에르메스|hermes/, en: "Hermes Picotin" },
    { name: /발롱블루/, brand: /까르띠에|cartier/, en: "Cartier Ballon Bleu" },
    { name: /탱크/, brand: /까르띠에|cartier/, en: "Cartier Tank" },
    { name: /러브/, brand: /까르띠에|cartier/, en: "Cartier Love" },
    { name: /저스트앵끌루/, brand: /까르띠에|cartier/, en: "Cartier Juste un Clou" },
    { name: /알함브라/, brand: /반클리프|vancleef/, en: "Van Cleef Arpels Alhambra" },
    { name: /레이디디올/, brand: /디올|dior/, en: "Dior Lady Dior" },
    { name: /북토트/, brand: /디올|dior/, en: "Dior Book Tote" },
    { name: /스피디/, brand: /루이비통|louis/, en: "Louis Vuitton Speedy" },
    { name: /알마/, brand: /루이비통|louis/, en: "Louis Vuitton Alma" },
    { name: /네버풀/, brand: /루이비통|louis/, en: "Louis Vuitton Neverfull" },
    { name: /카퓌신/, brand: /루이비통|louis/, en: "Louis Vuitton Capucines" },
    { name: /재키/, brand: /구찌|gucci/, en: "Gucci Jackie" },
    { name: /마몽/, brand: /구찌|gucci/, en: "Gucci GG Marmont" },
    { name: /서브마리너/, brand: /롤렉스|rolex/, en: "Rolex Submariner" },
    { name: /데이저스트/, brand: /롤렉스|rolex/, en: "Rolex Datejust" },
    { name: /스피드마스터/, brand: /오메가|omega/, en: "Omega Speedmaster" },
    { name: /리나일론|나일론/, brand: /프라다|prada/, en: "Prada Re-Nylon" }
  ];

  function modelEn(it, tr) {
    const hit = catalogHit(it);
    if (hit && hit.en) return String(hit.en).replace(/\s+/g, " ").trim();
    const nameKo = normKey(it.name);
    const brandKo = normKey(it.brand);
    for (let i = 0; i < MODEL_HINTS.length; i++) {
      const h = MODEL_HINTS[i];
      if (h.name.test(nameKo) && h.brand.test(brandKo)) return h.en;
    }
    const parts = [brandEn(it.brand), COLOR_EN[tr && tr.color] || "", TYPE_EN[tr && tr.type] || ""];
    return parts.filter(Boolean).join(" ");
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
    if (h >= 180 && h < 265) return "navy";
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
    const s = [settings.topTone, settings.topType, settings.bottomTone,
      settings.bottomType, (settings.lookOrder || []).join(",")].join("|");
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

  /* 확인용 — 사진 한 장이 지금 고른 조건과 얼마나 맞는지 */
  function matchOf(lk) {
    let score = 0;
    const hits = { top: false, topType: false, bottom: false, bottomType: false };
    if (lk.top.indexOf(settings.topTone) >= 0) { score += W_TONE; hits.top = true; }
    else if (lk.top.some((t) => nearFamily(TOP_FAMILY[t], TOP_FAMILY[settings.topTone]))) score += W_TONE_FAMILY;
    if (lk.bottom.indexOf(settings.bottomTone) >= 0) { score += W_TONE; hits.bottom = true; }
    else if (lk.bottom.some((b) => nearFamily(BOTTOM_FAMILY[b], BOTTOM_FAMILY[settings.bottomTone]))) score += W_TONE_FAMILY;
    if (settings.topType !== "all" && (lk.topType || []).indexOf(settings.topType) >= 0) {
      score += W_TYPE; hits.topType = true;
    }
    if (settings.bottomType !== "all" && (lk.bottomType || []).indexOf(settings.bottomType) >= 0) {
      score += W_TYPE; hits.bottomType = true;
    }
    /* 같은 옷의 색과 종류가 함께 맞으면 — '핑크 니트'처럼 한 벌이 정확히 맞는 사진을 위로 */
    if (hits.top && hits.topType) score += W_PAIR;
    if (hits.bottom && hits.bottomType) score += W_PAIR;
    return { score: score, hits: hits };
  }

  function rankedLookbooks() {
    const salt = lookSalt();
    const traits = selectedTraits();
    return LOOKBOOKS.map((lk, i) => {
      let score = matchOf(lk).score;
      let product = 0;
      traits.forEach((tr) => { product += itemScore(lk, tr); });
      score += Math.min(PRODUCT_CAP, product);
      return { lk: lk, score: score, tie: (i - salt + LOOKBOOKS.length) % LOOKBOOKS.length };
    }).sort((a, b) => b.score - a.score || a.tie - b.tie).map((x) => x.lk);
  }

  /* ------------------------------------------------------------ 보여 줄 장수
     억지로 3장을 채우지 않습니다. 색이 정확히 맞는 사진을 먼저 보고,
     정확한 사진이 한 장이라도 있으면 근접 계열로 나머지 칸을 채우지 않습니다.
       1) 색 둘 다 정확                     → 그 사진만 (1~3장, 딱 맞는 것만)
       2) 1)이 한 장도 없을 때 — 한쪽 정확 + 다른 쪽 근접 계열 (최대 2장)
       3) 2)도 없을 때 — 가장 가까운 한 장을 대표로
     예) 그레이 + 스카이블루 → 둘 다 맞는 1장만, 그레이+네이비·블랙+스카이블루는 붙이지 않음. */
  function shownLookbooks() {
    const ranked = rankedLookbooks();

    const exact = ranked.filter((lk) =>
      lk.top.indexOf(settings.topTone) >= 0 && lk.bottom.indexOf(settings.bottomTone) >= 0);
    if (exact.length) return exact.slice(0, SLOTS);

    const halfExact = ranked.filter((lk) => {
      const topExact = lk.top.indexOf(settings.topTone) >= 0;
      const bottomExact = lk.bottom.indexOf(settings.bottomTone) >= 0;
      if (topExact) return lk.bottom.some((b) => nearFamily(BOTTOM_FAMILY[b], BOTTOM_FAMILY[settings.bottomTone]));
      if (bottomExact) return lk.top.some((t) => nearFamily(TOP_FAMILY[t], TOP_FAMILY[settings.topTone]));
      return false;
    });
    if (halfExact.length) return halfExact.slice(0, 2);

    return ranked.slice(0, 1);
  }

  /* ==================================================== 구글 코디 검색 */
  /* 담은 제품의 구체적인 모델명(영문) + 고른 옷의 색·종류로 찾습니다. */
  function googleKeywords() {
    const parts = [];
    selectedTraits().forEach((tr) => {
      const name = modelEn(tr.it, tr);
      if (name && parts.indexOf(name) < 0) parts.push(name);
    });
    const topWord = [TOP_TONE_EN[settings.topTone],
      settings.topType === "all" ? "" : TOP_TYPE_EN[settings.topType]].filter(Boolean).join(" ");
    const bottomWord = [BOTTOM_TONE_EN[settings.bottomTone],
      settings.bottomType === "all" ? "" : BOTTOM_TYPE_EN[settings.bottomType]].filter(Boolean).join(" ");
    if (topWord) parts.push(topWord);
    if (bottomWord && bottomWord !== topWord) parts.push(bottomWord);
    parts.push("street style lookbook");
    return parts.filter(Boolean);
  }

  function googleImageUrl() {
    return "https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(googleKeywords().join(" "));
  }

  function syncPinLink() {
    if (!ui.el.pin) return;
    ui.el.pin.href = googleImageUrl();
  }

  /* =============================================================== UI 구축 */
  const MARKUP = `
  <div class="sr-backdrop sr-tab-root" id="srRoot">
    <div class="sr-sheet sr-sheet-tab" role="region" aria-label="Style Lookbook">
      <div class="sr-head">
        <div class="sr-head-l">
          <h3 class="sr-head-title sr-head-title-en">Style Lookbook</h3>
          <p class="sr-head-sub">내 명품에 어울리는 스트릿 코디</p>
        </div>
      </div>

      <div class="sr-body" id="srBody">
        <section class="sr-sec" id="srSecTone">
          <div class="sr-filter-block sr-filter-tone">
            <div class="sr-tone-label">상의 색상<em class="sr-tone-current" id="srTopToneName"></em></div>
            <div class="sr-row sr-swatch-row" id="srTopTones" data-no-swipe></div>
          </div>

          <div class="sr-filter-block sr-filter-tone">
            <div class="sr-tone-label">하의 색상<em class="sr-tone-current" id="srBottomToneName"></em></div>
            <div class="sr-row sr-swatch-row" id="srBottomTones" data-no-swipe></div>
          </div>

          <div class="sr-filter-block sr-filter-types">
            <button type="button" class="sr-select-wrap" id="srTopTypeBtn" aria-haspopup="listbox" aria-expanded="false">
              <span class="sr-select-label">상의</span>
              <span class="sr-select-box"><span class="sr-select-value" id="srTopType">전체</span></span>
            </button>
            <button type="button" class="sr-select-wrap" id="srBottomTypeBtn" aria-haspopup="listbox" aria-expanded="false">
              <span class="sr-select-label">하의</span>
              <span class="sr-select-box"><span class="sr-select-value" id="srBottomType">전체</span></span>
            </button>
          </div>
        </section>

        <section class="sr-sec" id="srSecItems">
          <div class="sr-sec-head">
            <span class="sr-sec-title">코디에 담을 제품 <em id="srCount">0 / 2</em></span>
          </div>
          <div class="sr-item-row" id="srItems" data-no-swipe></div>
          <p class="sr-empty" id="srNoItems" hidden>보석함에 제품을 등록하면 코디에 담을 수 있어요.</p>
        </section>

        <section class="sr-sec sr-sec-free" id="srSecFree">
          <div class="sr-sec-head">
            <span class="sr-sec-title">추천 스트릿 룩북 <em id="srFreeCount">(3)</em></span>
          </div>
          <p class="sr-free-tags" id="srFreeTags"></p>
          <div class="sr-free-grid" id="srFreeGrid" data-no-swipe></div>
          <p class="sr-free-desc">마음에 드는 사진을 탭하면 크게 볼 수 있어요.</p>
        </section>

        <section class="sr-sec sr-sec-pin" id="srSecPin">
          <a class="sr-pin" id="srPin" href="https://www.google.com/search?tbm=isch" target="_blank" rel="noopener noreferrer">
            <span class="sr-pin-ico" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.9-3.9" />
              </svg>
            </span>
            <span class="sr-pin-text">이 조합으로 더 많은 스타일 만나보기</span>
            <span class="sr-pin-ext" aria-hidden="true">↗</span>
          </a>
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
  </div>
  <div class="sr-pick" id="srPick" hidden>
    <div class="sr-pick-veil" data-pick-close></div>
    <div class="sr-pick-sheet" role="dialog" aria-modal="true" aria-labelledby="srPickTitle">
      <span class="sr-pick-grip" aria-hidden="true"></span>
      <div class="sr-pick-head">
        <span class="sr-pick-title" id="srPickTitle">상의 종류</span>
        <button class="sr-pick-x" id="srPickClose" type="button" data-pick-close aria-label="닫기">×</button>
      </div>
      <div class="sr-pick-list" id="srPickList" role="listbox" aria-label="종류 고르기"></div>
    </div>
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
    ui.el.topTypes = document.getElementById("srTopType");
    ui.el.bottomTones = document.getElementById("srBottomTones");
    ui.el.bottomTypes = document.getElementById("srBottomType");
    ui.el.items = document.getElementById("srItems");
    ui.el.count = document.getElementById("srCount");
    ui.el.noItems = document.getElementById("srNoItems");
    ui.el.secItems = document.getElementById("srSecItems");
    ui.el.freeCount = document.getElementById("srFreeCount");
    ui.el.freeTags = document.getElementById("srFreeTags");
    ui.el.freeGrid = document.getElementById("srFreeGrid");
    ui.el.pin = document.getElementById("srPin");
    ui.el.lightbox = document.getElementById("srLightbox");
    ui.el.lbImg = document.getElementById("srLbImg");
    ui.el.lbCap = document.getElementById("srLbCap");
    ui.el.lbClose = document.getElementById("srLbClose");

    ui.el.topToneName = document.getElementById("srTopToneName");
    ui.el.bottomToneName = document.getElementById("srBottomToneName");

    /* ---- 색상 — 글자 없는 원형 컬러 스와치 한 줄.
       고른 색은 금색 링으로 표시하고, 이름은 왼쪽 라벨 옆에 작게 적습니다. */
    const swatch = (t, attr) => `
      <button type="button" class="sr-sw" ${attr}="${t.id}" aria-pressed="false"
        aria-label="${escHtml(t.name)}" title="${escHtml(t.name)}">
        <span class="sr-sw-dot" style="--sw:${t.chip};--sw-ring:${t.ring}" aria-hidden="true"></span>
      </button>`;
    ui.el.topTones.innerHTML = TOP_TONES.map((t) => swatch(t, "data-top")).join("");
    ui.el.bottomTones.innerHTML = BOTTOM_TONES.map((t) => swatch(t, "data-bottom")).join("");

    /* ---- 종류 — 안드로이드 기본 드롭다운 대신 워티크 테마의 바텀시트 */
    ui.el.topTypeBtn = document.getElementById("srTopTypeBtn");
    ui.el.bottomTypeBtn = document.getElementById("srBottomTypeBtn");
    ui.el.pick = document.getElementById("srPick");
    ui.el.pickList = document.getElementById("srPickList");
    ui.el.pickTitle = document.getElementById("srPickTitle");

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
    /* 종류 고르기 — 테마에 맞춘 바텀시트(아이보리·다크 공통) */
    ui.el.topTypeBtn.addEventListener("click", () => openPick("top"));
    ui.el.bottomTypeBtn.addEventListener("click", () => openPick("bottom"));
    ui.el.pick.addEventListener("click", (e) => {
      if (e.target.closest("[data-pick-close]")) { closePick(); return; }
      const item = e.target.closest("[data-pick-value]");
      if (!item) return;
      if (pickSide === "top") settings.topType = item.dataset.pickValue;
      else settings.bottomType = item.dataset.pickValue;
      saveSettings();
      closePick();
      afterChange();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && ui.el.pick && !ui.el.pick.hidden) closePick();
    });

    /* ---- 코디에 담을 제품 — 한 줄 */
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

  /* ============================================================ 종류 고르기 */
  let pickSide = "top";

  function pickListFor(side) {
    return [{ id: "all", name: "전체" }].concat(side === "top" ? TOP_TYPES : BOTTOM_TYPES);
  }

  function openPick(side) {
    if (!ui.el.pick) return;
    pickSide = side;
    const cur = side === "top" ? settings.topType : settings.bottomType;
    ui.el.pickTitle.textContent = side === "top" ? "상의 종류" : "하의 종류";
    ui.el.pickList.innerHTML = pickListFor(side).map((t) => `
      <button type="button" class="sr-pick-item${t.id === cur ? " active" : ""}" data-pick-value="${t.id}"
        role="option" aria-selected="${t.id === cur ? "true" : "false"}">
        <span class="sr-pick-name">${escHtml(t.name)}</span>
        <span class="sr-pick-check" aria-hidden="true">${t.id === cur ? "✓" : ""}</span>
      </button>`).join("");
    const btn = side === "top" ? ui.el.topTypeBtn : ui.el.bottomTypeBtn;
    btn.setAttribute("aria-expanded", "true");
    ui.el.pick.hidden = false;
    requestAnimationFrame(() => ui.el.pick.classList.add("is-open"));
    const sel = ui.el.pickList.querySelector(".active") || ui.el.pickList.querySelector("button");
    if (sel) sel.focus({ preventScroll: true });
  }

  function closePick() {
    if (!ui.el.pick || ui.el.pick.hidden) return;
    ui.el.pick.classList.remove("is-open");
    const btn = pickSide === "top" ? ui.el.topTypeBtn : ui.el.bottomTypeBtn;
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      btn.focus({ preventScroll: true });
    }
    setTimeout(() => { ui.el.pick.hidden = true; }, 180);
  }

  /* ============================================================ 그리기 */
  function setActive(btn, on) {
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }

  function paintChips() {
    if (!ui.el.topTones) return;
    ui.el.topTones.querySelectorAll("[data-top]").forEach((b) => setActive(b, b.dataset.top === settings.topTone));
    ui.el.bottomTones.querySelectorAll("[data-bottom]").forEach((b) => setActive(b, b.dataset.bottom === settings.bottomTone));

    /* 라벨 옆에 고른 색 이름을 작게 — "상의 색상 · 아이보리·화이트" */
    const top = TOP_TONES.find((t) => t.id === settings.topTone);
    const bottom = BOTTOM_TONES.find((t) => t.id === settings.bottomTone);
    if (ui.el.topToneName) ui.el.topToneName.textContent = top ? " · " + top.name : "";
    if (ui.el.bottomToneName) ui.el.bottomToneName.textContent = bottom ? " · " + bottom.name : "";

    /* 종류 버튼에 지금 고른 이름을 적습니다 — "상의 · 니트·스웨터" */
    if (ui.el.topTypes) ui.el.topTypes.textContent = typeName(TOP_TYPES, settings.topType) || "전체";
    if (ui.el.bottomTypes) ui.el.bottomTypes.textContent = typeName(BOTTOM_TYPES, settings.bottomType) || "전체";
    if (ui.el.topTypeBtn) ui.el.topTypeBtn.classList.toggle("has-value", !!typeName(TOP_TYPES, settings.topType));
    if (ui.el.bottomTypeBtn) ui.el.bottomTypeBtn.classList.toggle("has-value", !!typeName(BOTTOM_TYPES, settings.bottomType));

    /* 고른 스와치가 화면 밖에 있으면 보이게 옆으로 살짝 밀어 줍니다. */
    [ui.el.topTones, ui.el.bottomTones].forEach((row) => {
      const on = row && row.querySelector(".sr-sw.active");
      if (!on) return;
      const r = row.getBoundingClientRect();
      const b = on.getBoundingClientRect();
      if (b.left < r.left || b.right > r.right) {
        row.scrollLeft += b.left - r.left - 8;
      }
    });
  }

  /* 사진이 없는 제품 — 보석함 실크 메달과 같은 브랜드 영문 2글자 이니셜 */
  function brandMonogram(it) {
    const name = String((it && it.brand) || "").trim();
    const brands = window.WORTHIQUE_BRANDS || [];
    const hit = brands.find((b) => b.name === name || (b.en && b.en === name));
    const src = String((hit && hit.en) || name || (it && it.name) || "W").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const latin = src.replace(/[^A-Za-z]/g, "");
    return latin.slice(0, 2).toUpperCase() || "W";
  }

  function noPhotoHtml(it) {
    return `<span class="sr-item-mono" aria-hidden="true">${escHtml(brandMonogram(it))}</span>`;
  }

  function paintItems() {
    if (!ui.el.items) return;
    const all = vaultItems();
    const chosen = selectedIds();
    const keepX = ui.el.items.scrollLeft;   // 골라도 줄이 처음으로 돌아가지 않게
    ui.el.count.textContent = chosen.length + " / " + MAX_ITEMS;

    ui.el.items.innerHTML = all.map((it) => {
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

    ui.el.items.scrollLeft = keepX;
    ui.el.noItems.hidden = all.length > 0;
  }

  function renderGrid() {
    if (!ui.el.freeGrid) return;
    const ranked = shownLookbooks();
    if (ui.el.freeCount) ui.el.freeCount.textContent = "(" + ranked.length + ")";

    if (ui.el.freeTags) {
      const words = [
        toneName(TOP_TONES, settings.topTone),
        typeName(TOP_TYPES, settings.topType),
        toneName(BOTTOM_TONES, settings.bottomTone),
        typeName(BOTTOM_TYPES, settings.bottomType)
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

  /* 조건·제품이 바뀌면 3장을 다시 그리고, 검색 링크도 함께 맞춥니다. */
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
    selectedIds();          // 보석함에서 지워진 제품은 선택에서도 뺩니다
    saveSettings();
    paintChips();
    /* 색상표는 늘 첫 색부터 — 상의 색상과 하의 색상이 같은 자리에서 같은 순서로
       보이게 합니다. (고른 색이 줄 끝에 있으면 paintChips 가 그 칩으로 밀어
       버려서, 열자마자 두 줄의 시작 색이 달라 보이기 때문입니다.) */
    [ui.el.topTones, ui.el.bottomTones].forEach((row) => {
      if (row) { try { row.scrollLeft = 0; } catch (e) { /* 무시 */ } }
    });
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
      shown: () => shownLookbooks().map((lk) => lk.id),
      matches: () => rankedLookbooks().slice(0, SLOTS).map((lk) => {
        const m = matchOf(lk);
        return { id: lk.id, score: m.score, top: m.hits.top, topType: m.hits.topType, bottom: m.hits.bottom, bottomType: m.hits.bottomType };
      }),
      keywords: () => googleKeywords(),
      count: () => LOOKBOOKS.length
    },
    get mode() { return "lookbook"; }
  };
})();
