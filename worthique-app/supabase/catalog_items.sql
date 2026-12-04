-- ============================================================================
-- Worthique (워티크) — 공식 정가 카탈로그 (선택 사항)
-- ============================================================================
-- 이 파일은 "앱을 지금 바로 동작시키기 위한" 파일이 아닙니다.
--   · 앱은 www/catalog.js 를 직접 읽어서 제품명 자동완성을 즉시 보여 줍니다.
--     (SQL Editor 를 한 번 더 실행하지 않아도 오늘 바로 동작합니다.)
--   · 이 표는 나중에 가격을 서버에서 한 번에 갱신하고 싶을 때 쓰는
--     중앙 저장소입니다. 값을 고치면 catalog.js 도 함께 갱신해 주세요.
--
-- 실행 방법: Supabase 대시보드 > SQL Editor 에 붙여 넣고 Run (여러 번 실행해도 안전)
-- 읽기: 로그인한 사용자 누구나 읽을 수 있습니다(가격표는 공개 정보).
-- 쓰기: service_role(관리자)만 가능합니다.
-- 기준일: 2026-12-04 (각 행 checked_at 은 실제 확인일)
-- ============================================================================

create table if not exists public.catalog_items (
  id            text primary key,
  brand         text        not null,
  name          text        not null,
  spec          text,
  category      text        not null default '주얼리',
  current_price bigint      not null check (current_price > 0),
  price_basis   text        not null default '공식몰',
  source_url    text,
  checked_at    date        not null,
  updated_at    timestamptz not null default now()
);

comment on table public.catalog_items is
  '제품명 자동완성용 인기 명품 공식 정가 카탈로그. 앱은 www/catalog.js 를 우선 사용합니다.';
comment on column public.catalog_items.price_basis is
  '공식몰 = 브랜드 공식 온라인 스토어 확인, 보도 = 공식 가격 조정 보도, 매장가 = 공식 매장 정가';

alter table public.catalog_items enable row level security;

drop policy if exists "catalog_items: read all" on public.catalog_items;
create policy "catalog_items: read all" on public.catalog_items
  for select using (true);

-- ---------------------------------------------------------------------------
-- 시드 데이터 (66개 모델)
-- ---------------------------------------------------------------------------
insert into public.catalog_items
  (id, brand, name, spec, category, current_price, price_basis, source_url, checked_at)
values
  ('cartier-love-bracelet-classic', '까르띠에', '러브 브레이슬릿', '클래식 모델 · 옐로우 골드 18K', '주얼리', 12700000, '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/love/', '2026-12-04'),
  ('cartier-love-bracelet-medium', '까르띠에', '러브 브레이슬릿', '미디엄 모델 · 옐로우 골드 18K', '주얼리', 10500000, '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/love/', '2026-12-04'),
  ('cartier-love-bracelet-small', '까르띠에', '러브 브레이슬릿', '스몰 모델 · 옐로우 골드 18K', '주얼리', 8300000, '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/love/', '2026-12-04'),
  ('cartier-love-ring-classic', '까르띠에', '러브 링', '클래식 모델 · 옐로우 골드 18K', '주얼리', 3330000, '공식몰', 'https://www.cartier.com/ko-kr/주얼리/링/love/', '2026-12-04'),
  ('cartier-juc-bracelet-small', '까르띠에', '저스트 앵 끌루 브레이슬릿', '스몰 모델 · 폭 2.5mm · 옐로우 골드', '주얼리', 6450000, '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/저스트-앵-끌루/', '2026-12-04'),
  ('cartier-juc-bracelet-classic', '까르띠에', '저스트 앵 끌루 브레이슬릿', '클래식 모델 · 폭 3.5mm · 옐로우 골드', '주얼리', 13700000, '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/저스트-앵-끌루/', '2026-12-04'),
  ('cartier-trinity-ring-classic', '까르띠에', '트리니티 링', '클래식 모델 · 3색 골드 18K', '주얼리', 3700000, '공식몰', 'https://www.cartier.com/ko-kr/주얼리/링/트리니티/', '2026-12-04'),
  ('cartier-ballon-bleu-28', '까르띠에', '발롱 블루 드 까르띠에 워치', '28mm · 스틸 · 쿼츠 (WSBB0073)', '시계', 8800000, '공식몰', 'https://www.cartier.com/ko-kr/시계/', '2026-12-04'),
  ('cartier-tank-francaise-small', '까르띠에', '탱크 프랑세즈 워치', '스몰 모델 · 25.7×21.2mm · 스틸 · 쿼츠', '시계', 6900000, '보도', 'https://www.newsis.com/view/NISX20260521_0003638555', '2026-05-21'),
  ('cartier-santos-large', '까르띠에', '산토스 드 까르띠에 워치', '라지 모델 · 스틸 · 오토매틱', '시계', 17100000, '공식몰', 'https://www.cartier.com/ko-kr/시계/', '2026-12-04'),
  ('chanel-classic-1112-medium', '샤넬', '클래식 11.12 백', '미디엄 · 25.5×15.5×6.5cm · 램스킨 (A01112)', '가방', 18800000, '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266', '2026-07-14'),
  ('chanel-classic-small', '샤넬', '클래식 플랩 백', '스몰 · 23×14.5×6cm · 그레인드 카프스킨 (A01113)', '가방', 18080000, '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266', '2026-07-14'),
  ('chanel-25-small', '샤넬', '샤넬 25 백', '스몰 · 카프스킨', '가방', 10420000, '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266', '2026-04-02'),
  ('chanel-classic-woc', '샤넬', '클래식 지갑 온 체인', 'WOC · 체인 지갑 · 램스킨', '가방', 6355000, '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266', '2026-07-14'),
  ('chanel-j12-33', '샤넬', 'J12 워치', '칼리버 12.2 · 33mm · 세라믹', '시계', 13020000, '공식몰', 'https://www.chanel.com/kr/watches-fine-jewelry/iconic-creations/', '2026-12-04'),
  ('chanel-coco-crush-ring', '샤넬', '코코 크러쉬 링', '미니 모델 · 화이트 골드 18K · 다이아몬드 (J11871)', '주얼리', 8820000, '공식몰', 'https://www.chanel.com/kr/watches-fine-jewelry/iconic-creations/', '2026-12-04'),
  ('chanel-coco-crush-necklace', '샤넬', '코코 크러쉬 네크리스', '스몰 모델 · 베이지 골드 18K (J12306)', '주얼리', 4890000, '공식몰', 'https://www.chanel.com/kr/fine-jewelry/', '2026-11-04'),
  ('vca-vintage-alhambra-pendant-mop', '반클리프 아펠', '빈티지 알함브라 펜던트', '18K 옐로우 골드 · 화이트 마더오브펄', '주얼리', 5050000, '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html', '2026-11-18'),
  ('vca-vintage-alhambra-pendant-onyx', '반클리프 아펠', '빈티지 알함브라 펜던트', '18K 옐로우 골드 · 오닉스 (VCARA45800)', '주얼리', 4770000, '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html', '2026-11-18'),
  ('vca-vintage-alhambra-bracelet-5', '반클리프 아펠', '빈티지 알함브라 브레이슬릿', '5모티브 · 18K 옐로우 골드 · 마더오브펄', '주얼리', 8100000, '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html', '2026-11-18'),
  ('vca-sweet-alhambra-pendant', '반클리프 아펠', '스위트 알함브라 펜던트', '18K 옐로우 골드 · 화이트 마더오브펄', '주얼리', 2850000, '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html', '2026-11-18'),
  ('vca-frivole-mini-bracelet', '반클리프 아펠', '프리볼 브레이슬릿', '미니 모델 · 18K 옐로우 골드 · 다이아몬드', '주얼리', 3180000, '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html', '2026-11-18'),
  ('vca-magic-alhambra-long-necklace', '반클리프 아펠', '매직 알함브라 롱 네크리스', '1모티브 · 18K 골드', '주얼리', 10900000, '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html', '2026-11-18'),
  ('tiffany-together-milgrain-3mm', '티파니', '티파니 투게더 밀그레인 밴드 링', '플래티넘 · 두께 3mm', '주얼리', 2470000, '공식몰', 'https://www.tiffany.kr/jewelry/rings/', '2026-12-04'),
  ('tiffany-t1-ring-rose', '티파니', '티파니 T T1 링', '로즈 골드 18K', '주얼리', 2900000, '공식몰', 'https://www.tiffany.kr/jewelry/rings/', '2026-12-04'),
  ('tiffany-t1-ring-rose-diamond', '티파니', '티파니 T T1 링', '로즈 골드 18K · 다이아몬드 세팅', '주얼리', 4760000, '공식몰', 'https://www.tiffany.kr/jewelry/rings/', '2026-12-04'),
  ('tiffany-t-smile-pendant', '티파니', '티파니 T 스마일 펜던트', '스몰 · 로즈 골드 · 다이아몬드 세팅', '주얼리', 3490000, '공식몰', 'https://www.tiffany.kr/jewelry/', '2026-12-04'),
  ('tiffany-lock-ring', '티파니', '티파니 락 링', '옐로우 골드 18K', '주얼리', 2230000, '공식몰', 'https://www.tiffany.kr/jewelry/rings/', '2026-12-04'),
  ('tiffany-hardware-bracelet', '티파니', '티파니 하드웨어 스몰 링크 브레이슬릿', '로즈 골드 18K', '주얼리', 11150000, '공식몰', 'https://www.tiffany.kr/jewelry/', '2026-12-04'),
  ('hermes-clic-h-pm', '에르메스', '클릭 H 브레이슬릿', 'PM · 폭 12mm · 옐로우 골드 도금 (H700001F)', '주얼리', 1260000, '공식몰', 'https://www.hermes.com/kr/ko/', '2026-12-04'),
  ('hermes-heure-h-25', '에르메스', 'H 아워 워치', '스몰 모델 · 25mm · 스틸 케이스 · 가죽 스트랩', '시계', 5610000, '공식몰', 'https://www.hermes.com/kr/ko/category/timepieces/', '2026-12-04'),
  ('hermes-heure-h-21', '에르메스', 'H 아워 워치', '미니 모델 · 21mm · 스틸 케이스 · 가죽 스트랩', '시계', 5330000, '공식몰', 'https://www.hermes.com/kr/ko/category/timepieces/', '2026-12-04'),
  ('hermes-kelly-watch-mini', '에르메스', '켈리 워치', '미니 모델 · 16mm · 스틸', '시계', 7300000, '공식몰', 'https://www.hermes.com/kr/ko/category/timepieces/', '2026-12-04'),
  ('hermes-picotin-18', '에르메스', '피코탄 락 18', 'PM · 18×19×13.5cm · 클레망스', '가방', 5360000, '매장가', 'https://baguseek.com/ko/에르메스-피코탄18-완벽-가이드', '2026-06-05'),
  ('hermes-kelly-25', '에르메스', '켈리 25', '엡솜 · 셀리에/르투르네', '가방', 19160000, '보도', 'https://baguseek.com/ko/에르메스-켈리-가격-가이드-2026', '2026-01-05'),
  ('bvlgari-bzero1-necklace', '불가리', '비제로원 네크리스', '미니 · 18K 로즈 골드', '주얼리', 3550000, '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/비제로원', '2026-12-04'),
  ('bvlgari-bzero1-ring-3band', '불가리', '비제로원 링', '3밴드 · 18K 로즈 골드 (335930)', '주얼리', 4630000, '공식몰', 'https://www.bulgari.com/ko-kr/335930.html', '2026-12-04'),
  ('bvlgari-bzero1-bracelet', '불가리', '비제로원 브레이슬릿', '18K 로즈 골드', '주얼리', 7200000, '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/비제로원', '2026-12-04'),
  ('bvlgari-divas-dream-necklace', '불가리', '디바스 드림 네크리스', '18K 로즈 골드', '주얼리', 3940000, '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/디바스-드림', '2026-12-04'),
  ('bvlgari-divas-dream-bracelet', '불가리', '디바스 드림 브레이슬릿', '18K 로즈 골드', '주얼리', 2790000, '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/디바스-드림', '2026-12-04'),
  ('bvlgari-serpenti-viper-bracelet', '불가리', '세르펜티 바이퍼 브레이슬릿', '18K 골드', '주얼리', 20000000, '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/세르펜티', '2026-12-04'),
  ('damiani-belle-epoque-necklace-diamond', '다미아니', '벨 에포크 네크리스', '18K 핑크 골드 · 다이아몬드 세팅', '주얼리', 6490000, '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque', '2026-12-04'),
  ('damiani-belle-epoque-necklace-16x20', '다미아니', '벨 에포크 네크리스', '16×20mm · 18K 핑크 골드', '주얼리', 6290000, '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque', '2026-12-04'),
  ('damiani-belle-epoque-reel-ring', '다미아니', '벨 에포크 릴 링', '폭 8.3mm · 18K 옐로우 골드', '주얼리', 5120000, '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque', '2026-12-04'),
  ('damiani-belle-epoque-reel-ring-diamond', '다미아니', '벨 에포크 릴 링', '폭 8.3mm · 18K 핑크 골드 · 다이아몬드', '주얼리', 10490000, '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque', '2026-12-04'),
  ('damiani-mimosa-ring', '다미아니', '미모사 링', '18K 핑크 골드 · 다이아몬드 세팅', '주얼리', 4490000, '공식몰', 'https://www.damiani.com/ko_kr/jewelry/mimosa', '2026-12-04'),
  ('rolex-submariner-date-126610ln', '롤렉스', '서브마리너 데이트', '레퍼런스 126610LN · 41mm · 오이스터스틸', '시계', 17500000, '공식몰', 'https://www.rolex.com/ko-kr/watches/submariner/m126610ln-0001', '2026-12-04'),
  ('rolex-submariner-124060', '롤렉스', '서브마리너', '레퍼런스 124060 · 41mm · 오이스터스틸', '시계', 15540000, '공식몰', 'https://www.rolex.com/ko-kr/watches/submariner/all-models', '2026-12-04'),
  ('rolex-daytona-steel', '롤렉스', '코스모그래프 데이토나', '40mm · 오이스터스틸', '시계', 25990000, '공식몰', 'https://www.rolex.com/ko-kr/watches/cosmograph-daytona/all-models', '2026-12-04'),
  ('rolex-datejust-36-steel', '롤렉스', '데이트저스트 36', '36mm · 오이스터스틸', '시계', 12570000, '공식몰', 'https://www.rolex.com/ko-kr/watches/datejust/all-models', '2026-12-04'),
  ('rolex-datejust-41-steel', '롤렉스', '데이트저스트 41', '41mm · 오이스터스틸', '시계', 13760000, '공식몰', 'https://www.rolex.com/ko-kr/watches/datejust/all-models', '2026-12-04'),
  ('rolex-gmt-master-ii', '롤렉스', 'GMT-마스터 II', '40mm · 오이스터스틸', '시계', 18170000, '공식몰', 'https://www.rolex.com/ko-kr/watches/gmt-master-ii/all-models', '2026-12-04'),
  ('lv-speedy-bandouliere-25', '루이비통', '스피디 반둘리에 25', '25×19×15cm · 모노그램 코팅 캔버스', '가방', 2880000, '공식몰', 'https://view.mk.co.kr/life/article/285301/', '2026-10-15'),
  ('lv-alma-bb', '루이비통', '알마 BB', '23.5×17.5×11.5cm · 모노그램', '가방', 2880000, '공식몰', 'https://view.mk.co.kr/life/article/285301/', '2026-10-15'),
  ('lv-neverfull-mm', '루이비통', '네버풀 MM', '47×28×14cm · 모노그램', '가방', 2900000, '공식몰', 'https://view.mk.co.kr/life/article/285301/', '2026-10-15'),
  ('lv-capucines-mini', '루이비통', '카퓌신 미니', '21×14×8cm · 송아지 가죽', '가방', 9380000, '보도', 'https://www.mk.co.kr/news/economy/11958935', '2026-02-10'),
  ('lv-pochette-metis', '루이비통', '포셰트 메티스', '25×19×7cm · 모노그램 (M40780)', '가방', 3470000, '매장가', 'https://kr.louisvuitton.com/kor-kr/homepage', '2026-12-04'),
  ('dior-lady-dior-mini', '디올', '레이디 디올 미니 백', '17×15×7cm · 블랙 페이턴트 까나쥬 (M0505OWCB)', '가방', 7500000, '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags', '2026-12-04'),
  ('dior-lady-dior-chain-mini', '디올', '레이디 디올 체인 백 미니', '블랙 까나쥬 램스킨 (M0505OUQA)', '가방', 7900000, '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags', '2026-12-04'),
  ('dior-book-tote-medium', '디올', '디올 북 토트 백', '미디엄 · 36×27.5×16.5cm · 블루 디올 오블리크 자카드', '가방', 5300000, '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags/dior-book-tote', '2026-12-04'),
  ('dior-book-tote-mini', '디올', '디올 북 토트 미니 백', '21.5×13×7.5cm · 블랙 매크로까나쥬', '가방', 4100000, '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags/dior-book-tote', '2026-12-04'),
  ('dior-oblique-ring', '디올', '디올 오블리크 반지', '실버 피니시 메탈 · 크리스탈', '주얼리', 580000, '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/fashion-jewellery/rings', '2026-12-04'),
  ('gucci-bamboo-1947-mini', '구찌', '구찌 뱀부 1947 미니백', '17.5×11.5×6cm · 블랙 그레이니 레더', '가방', 6000000, '공식몰', 'https://www.gucci.com/kr/ko/', '2026-12-04'),
  ('gucci-horsebit-1955-medium', '구찌', '홀스빗 1955 미디엄 숄더백', '25×18×8cm · GG 수프림', '가방', 4300000, '공식몰', 'https://www.gucci.com/kr/ko/', '2026-12-04'),
  ('gucci-gg-marmont-mini', '구찌', 'GG 마몽 미니 숄더백', '16.5×9.5×4.5cm · 마틀라세 레더', '가방', 2430000, '공식몰', 'https://www.gucci.com/kr/ko/', '2026-12-04'),
  ('gucci-mercato-small-tote', '구찌', '메르카토 스몰 토트백', '레더 토트', '가방', 3500000, '보도', 'https://www.ajunews.com/view/20261203102423833', '2026-12-03')
on conflict (id) do update set
  brand = excluded.brand,
  name = excluded.name,
  spec = excluded.spec,
  category = excluded.category,
  current_price = excluded.current_price,
  price_basis = excluded.price_basis,
  source_url = excluded.source_url,
  checked_at = excluded.checked_at,
  updated_at = now();

-- 확인
-- select brand, count(*) from public.catalog_items group by brand order by brand;
