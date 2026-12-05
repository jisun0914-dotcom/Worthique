-- ============================================================================
-- 워티크(Worthique) v8 — 공통 정가 DB + 관리자 정가 수정
-- ============================================================================
-- 실행 방법: Supabase 대시보드 > SQL Editor 에 이 파일 전체를 붙여 넣고 Run
--            https://supabase.com/dashboard/project/aitzwkshtgmvoyympoep/sql/new
-- 여러 번 실행해도 안전합니다(idempotent).
--
-- 이 파일이 만드는 것
--   1) public.catalog_items          공통 정가 카탈로그 (앱 catalog.js 134종 시드)
--   2) public.catalog_price_history  정가 변경 이력 (관리자 수정 기록)
--   3) public.worthique_admins       관리자 이메일 목록
--   4) RLS: 읽기는 누구나, 쓰기는 관리자만
--   5) 위시리스트 정가 열(선택) — '정가 다시 검색' 결과를 위시리스트에 저장
--
-- 관리자 등록 (아래 6번 DO 블록이 자동으로 해 줍니다)
--   · worthique_admins 가 비어 있으면, auth.users 에서 가장 최근에 로그인한
--     계정의 이메일을 관리자로 넣습니다. (지금은 지선님 한 분만 쓰고 있습니다)
--   · 다른 이메일을 관리자로 넣으려면:
--       insert into public.worthique_admins (email) values ('메일주소')
--       on conflict (email) do nothing;
--   · 앱에서 로그인한 이메일은 앱 > 설정 탭 맨 위 계정 카드에 그대로 보입니다.
--   · SQL Editor 에서 확인:  select email from public.worthique_admins;
-- ============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- 1. catalog_items — 공통 정가 카탈로그
-- ---------------------------------------------------------------------------
create table if not exists public.catalog_items (
  id            text primary key,
  brand         text        not null,
  en            text,
  name          text        not null,
  spec          text,
  current_price bigint      not null check (current_price > 0),
  checked_at    date,
  category      text,
  basis         text,        -- 공식몰 | 보도 | 매장가 | 가이드
  source        text,        -- 근거 URL
  updated_at    timestamptz not null default now(),
  updated_by    text         -- 마지막으로 고친 관리자 이메일
);

-- 옛 catalog_items.sql 로 이미 만들어 둔 경우(price_basis/source_url)를 새 이름으로 옮깁니다.
alter table public.catalog_items add column if not exists en         text;
alter table public.catalog_items add column if not exists basis      text;
alter table public.catalog_items add column if not exists source     text;
alter table public.catalog_items add column if not exists category   text;
alter table public.catalog_items add column if not exists updated_by text;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'catalog_items'
                and column_name = 'price_basis') then
    execute 'update public.catalog_items set basis = coalesce(basis, price_basis)';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'catalog_items'
                and column_name = 'source_url') then
    execute 'update public.catalog_items set source = coalesce(source, source_url)';
  end if;
end $$;

comment on table public.catalog_items is
  '공통 정가 카탈로그. 앱은 시작할 때 이 표를 읽어 catalog.js 대신 최신 정가를 씁니다.';
comment on column public.catalog_items.basis is
  '공식몰 = 브랜드 공식 온라인 스토어 확인, 보도 = 공식 가격 조정 보도, 매장가 = 공식 매장 정가, 가이드 = 공식가 정리 가이드';

create index if not exists catalog_items_brand_idx on public.catalog_items (brand);

-- ---------------------------------------------------------------------------
-- 2. catalog_price_history — 정가 변경 이력
-- ---------------------------------------------------------------------------
create table if not exists public.catalog_price_history (
  id          uuid primary key default gen_random_uuid(),
  catalog_id  text not null references public.catalog_items (id) on delete cascade,
  price       bigint not null,
  checked_at  date,
  basis       text,
  note        text,
  created_at  timestamptz not null default now()
);

create index if not exists catalog_price_history_item_idx
  on public.catalog_price_history (catalog_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. worthique_admins — 관리자 이메일
-- ---------------------------------------------------------------------------
create table if not exists public.worthique_admins (
  email      text primary key,
  created_at timestamptz not null default now()
);

-- 관리자 판별 함수 — RLS 정책에서 씁니다. (본인 이메일이 목록에 있는지)
create or replace function public.worthique_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
      from public.worthique_admins a
     where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

revoke all on function public.worthique_is_admin() from public;
revoke all on function public.worthique_is_admin() from anon;
grant execute on function public.worthique_is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. 권한 (GRANT) — 읽기는 공개, 쓰기는 로그인 사용자에게 주고 RLS 로 관리자만 허용
-- ---------------------------------------------------------------------------
grant select on public.catalog_items         to anon, authenticated;
grant insert, update, delete on public.catalog_items to authenticated;
grant select on public.catalog_price_history to anon, authenticated;
grant insert on public.catalog_price_history to authenticated;
grant select on public.worthique_admins      to authenticated;
revoke all on public.worthique_admins from anon;

-- ---------------------------------------------------------------------------
-- 5. RLS
-- ---------------------------------------------------------------------------
alter table public.catalog_items         enable row level security;
alter table public.catalog_price_history enable row level security;
alter table public.worthique_admins      enable row level security;

drop policy if exists "catalog_items: read all"     on public.catalog_items;
drop policy if exists "catalog_items: admin insert" on public.catalog_items;
drop policy if exists "catalog_items: admin update" on public.catalog_items;
drop policy if exists "catalog_items: admin delete" on public.catalog_items;

create policy "catalog_items: read all" on public.catalog_items
  for select to anon, authenticated using (true);

create policy "catalog_items: admin insert" on public.catalog_items
  for insert to authenticated with check (public.worthique_is_admin());

create policy "catalog_items: admin update" on public.catalog_items
  for update to authenticated
  using (public.worthique_is_admin())
  with check (public.worthique_is_admin());

create policy "catalog_items: admin delete" on public.catalog_items
  for delete to authenticated using (public.worthique_is_admin());

drop policy if exists "catalog_price_history: read all"     on public.catalog_price_history;
drop policy if exists "catalog_price_history: admin insert" on public.catalog_price_history;

create policy "catalog_price_history: read all" on public.catalog_price_history
  for select to anon, authenticated using (true);

create policy "catalog_price_history: admin insert" on public.catalog_price_history
  for insert to authenticated with check (public.worthique_is_admin());

-- 관리자 표는 본인 이메일 한 줄만 보입니다. (앱의 관리자 판별용)
drop policy if exists "worthique_admins: read own" on public.worthique_admins;
create policy "worthique_admins: read own" on public.worthique_admins
  for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

-- ---------------------------------------------------------------------------
-- 6. 관리자 자동 등록 — 목록이 비어 있을 때만
-- ---------------------------------------------------------------------------
do $$
declare
  v_email text;
begin
  if not exists (select 1 from public.worthique_admins) then
    select u.email into v_email
      from auth.users u
     where u.email is not null
     order by coalesce(u.last_sign_in_at, u.created_at) desc
     limit 1;
    if v_email is not null then
      insert into public.worthique_admins (email) values (v_email)
      on conflict (email) do nothing;
      raise notice '관리자로 등록했습니다: %', v_email;
    else
      raise notice 'auth.users 에 이메일이 없습니다. 앱 > 설정에 보이는 이메일을 worthique_admins 에 넣어 주세요.';
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. 시드 — 앱의 catalog.js 134종
-- ---------------------------------------------------------------------------
insert into public.catalog_items
  (id, brand, en, name, spec, current_price, checked_at, category, basis, source)
values
  ('cartier-love-bracelet-classic', '까르띠에', 'Cartier LOVE Bracelet', '러브 브레이슬릿', '클래식 모델 · 옐로우 골드 18K', 12700000, '2026-12-04', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/love/'),
  ('cartier-love-bracelet-medium', '까르띠에', 'Cartier LOVE Bracelet', '러브 브레이슬릿', '미디엄 모델 · 옐로우 골드 18K', 10500000, '2026-12-04', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/love/'),
  ('cartier-love-bracelet-small', '까르띠에', 'Cartier LOVE Bracelet', '러브 브레이슬릿', '스몰 모델 · 옐로우 골드 18K', 8300000, '2026-12-04', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/love/'),
  ('cartier-love-ring-classic', '까르띠에', 'Cartier LOVE Ring', '러브 링', '클래식 모델 · 옐로우 골드 18K', 3330000, '2026-12-04', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/링/love/'),
  ('cartier-juc-bracelet-small', '까르띠에', 'Cartier Juste un Clou', '저스트 앵 끌루 브레이슬릿', '스몰 모델 · 폭 2.5mm · 옐로우 골드', 6450000, '2026-12-04', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/저스트-앵-끌루/'),
  ('cartier-juc-bracelet-classic', '까르띠에', 'Cartier Juste un Clou', '저스트 앵 끌루 브레이슬릿', '클래식 모델 · 폭 3.5mm · 옐로우 골드', 13700000, '2026-12-04', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/저스트-앵-끌루/'),
  ('cartier-trinity-ring-classic', '까르띠에', 'Cartier Trinity Ring', '트리니티 링', '클래식 모델 · 3색 골드 18K', 3700000, '2026-12-04', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/링/트리니티/'),
  ('cartier-ballon-bleu-28', '까르띠에', 'Cartier Ballon Bleu', '발롱 블루 드 까르띠에 워치', '28mm · 스틸 · 쿼츠 (WSBB0073)', 8800000, '2026-12-04', '시계', '공식몰', 'https://www.cartier.com/ko-kr/시계/'),
  ('cartier-tank-francaise-small', '까르띠에', 'Cartier Tank Française', '탱크 프랑세즈 워치', '스몰 모델 · 25.7×21.2mm · 스틸 · 쿼츠', 6900000, '2026-05-21', '시계', '보도', 'https://www.newsis.com/view/NISX20260521_0003638555'),
  ('cartier-santos-large', '까르띠에', 'Cartier Santos', '산토스 드 까르띠에 워치', '라지 모델 · 스틸 · 오토매틱', 17100000, '2026-12-04', '시계', '공식몰', 'https://www.cartier.com/ko-kr/시계/'),
  ('cartier-love-pendant-yg', '까르띠에', 'Cartier LOVE Pendant', '러브 펜던트', '옐로우 골드 18K · 체인 45cm', 4340000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/네크리스/love/'),
  ('cartier-love-necklace-multiwear-yg', '까르띠에', 'Cartier LOVE Necklace', '러브 네크리스, 멀티-웨어', '옐로우 골드 18K · 112.5cm (B7225052)', 18700000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/네크리스/love/'),
  ('cartier-juc-ring-classic-yg', '까르띠에', 'Cartier Juste un Clou Ring', '저스트 앵 끌루 링', '클래식 모델 · 폭 2.6mm · 옐로우 골드 (B4092550)', 4610000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/링/저스트-앵-끌루/'),
  ('cartier-juc-ring-small-yg', '까르띠에', 'Cartier Juste un Clou Ring', '저스트 앵 끌루 링', '스몰 모델 · 옐로우 골드', 2280000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/링/저스트-앵-끌루/'),
  ('cartier-trinity-bracelet', '까르띠에', 'Cartier Trinity Bracelet', '트리니티 브레이슬릿', '3색 골드 18K (B6016700)', 1680000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/트리니티/'),
  ('cartier-trinity-bracelet-chain', '까르띠에', 'Cartier Trinity Bracelet', '트리니티 브레이슬릿', '체인형 · 3색 골드 18K', 2670000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/트리니티/'),
  ('cartier-clash-bracelet-small-pg', '까르띠에', 'Cartier Clash de Cartier Bracelet', '클래쉬 드 까르띠에 브레이슬릿', '스몰 모델 · 핑크 골드 18K', 13700000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/브레이슬릿/클래쉬-드-까르띠에/'),
  ('cartier-panthere-ring-small-pg', '까르띠에', 'Cartier Panthère de Cartier Ring', '팬더 드 까르띠에 링', '스몰 모델 · 핑크 골드 · 차보라이트 가넷·오닉스 (CRB4230000)', 6400000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/링/팬더-드-까르띠에/'),
  ('cartier-panthere-ring-medium-pg', '까르띠에', 'Cartier Panthère de Cartier Ring', '팬더 드 까르띠에 링', '미디엄 모델 · 핑크 골드 · 차보라이트 가넷·오닉스', 12300000, '2026-12-05', '주얼리', '공식몰', 'https://www.cartier.com/ko-kr/주얼리/컬렉션/팬더-드-까르띠에/'),
  ('cartier-tank-must-small-leather', '까르띠에', 'Cartier Tank Must', '탱크 머스트 워치', '스몰 29.5×22mm · 스틸 · 가죽 스트랩 (WSTA0135)', 5800000, '2026-12-05', '시계', '공식몰', 'https://www.cartier.com/ko-kr/watches/all-collections/tank/'),
  ('cartier-tank-must-small-steel', '까르띠에', 'Cartier Tank Must', '탱크 머스트 워치', '스몰 29.5×22mm · 스틸 브레이슬릿 (WSTA0107)', 6350000, '2026-12-05', '시계', '공식몰', 'https://www.cartier.com/ko-kr/watches/all-collections/tank/'),
  ('cartier-tank-must-large-steel', '까르띠에', 'Cartier Tank Must', '탱크 머스트 워치', '라지 33.7×25.5mm · 스틸 브레이슬릿 (WSTA0106)', 6800000, '2026-12-05', '시계', '공식몰', 'https://www.cartier.com/ko-kr/watches/all-collections/tank/'),
  ('chanel-classic-1112-medium', '샤넬', 'Chanel Classic 11.12', '클래식 11.12 백', '미디엄 · 25.5×15.5×6.5cm · 램스킨 (A01112)', 18800000, '2026-07-14', '가방', '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266'),
  ('chanel-classic-small', '샤넬', 'Chanel Classic Flap Small', '클래식 플랩 백', '스몰 · 23×14.5×6cm · 그레인드 카프스킨 (A01113)', 18080000, '2026-07-14', '가방', '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266'),
  ('chanel-25-small', '샤넬', 'Chanel 25', '샤넬 25 백', '스몰 · 카프스킨', 10420000, '2026-04-02', '가방', '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266'),
  ('chanel-classic-woc', '샤넬', 'Chanel Classic WOC', '클래식 지갑 온 체인', 'WOC · 체인 지갑 · 램스킨', 6355000, '2026-07-14', '가방', '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266'),
  ('chanel-j12-33', '샤넬', 'Chanel J12', 'J12 워치', '칼리버 12.2 · 33mm · 세라믹', 13020000, '2026-12-04', '시계', '공식몰', 'https://www.chanel.com/kr/watches-fine-jewelry/iconic-creations/'),
  ('chanel-coco-crush-ring', '샤넬', 'Chanel Coco Crush', '코코 크러쉬 링', '미니 모델 · 화이트 골드 18K · 다이아몬드 (J11871)', 8820000, '2026-12-04', '주얼리', '공식몰', 'https://www.chanel.com/kr/watches-fine-jewelry/iconic-creations/'),
  ('chanel-coco-crush-necklace', '샤넬', 'Chanel Coco Crush', '코코 크러쉬 네크리스', '스몰 모델 · 베이지 골드 18K (J12306)', 4890000, '2026-11-04', '주얼리', '공식몰', 'https://www.chanel.com/kr/fine-jewelry/'),
  ('chanel-boy-flap-medium', '샤넬', 'Chanel Boy Chanel Flap Bag', '보이 샤넬 플랩백', '미디엄 · 램스킨 · 골드 메탈', 12350000, '2026-12-05', '가방', '보도', 'https://www.mt.co.kr/living/2026/07/14/2026071413484722266'),
  ('chanel-coco-crush-bracelet-beige', '샤넬', 'Chanel Coco Crush Bracelet', '코코 크러쉬 브레이슬릿', '베이지 골드 18K · 퀼팅 모티프 (J13185)', 15700000, '2026-12-05', '주얼리', '공식몰', 'https://www.chanel.cn/kr/fine-jewelry/p/J13185/coco-crush-bracelet/'),
  ('chanel-coco-crush-bracelet-mini-beige', '샤넬', 'Chanel Coco Crush Bracelet Mini', '코코 크러쉬 브레이슬릿', '미니 모델 · 베이지 골드 18K (J12324)', 9350000, '2026-12-05', '주얼리', '가이드', 'https://jewel.bbiyap.com/posts/chanel-coco-crush-bracelet-review-2026/'),
  ('vca-vintage-alhambra-pendant-mop', '반클리프 아펠', 'Van Cleef Vintage Alhambra', '빈티지 알함브라 펜던트', '18K 옐로우 골드 · 화이트 마더오브펄', 5050000, '2026-11-18', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html'),
  ('vca-vintage-alhambra-pendant-onyx', '반클리프 아펠', 'Van Cleef Vintage Alhambra', '빈티지 알함브라 펜던트', '18K 옐로우 골드 · 오닉스 (VCARA45800)', 4770000, '2026-11-18', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html'),
  ('vca-vintage-alhambra-bracelet-5', '반클리프 아펠', 'Van Cleef Vintage Alhambra', '빈티지 알함브라 브레이슬릿', '5모티브 · 18K 옐로우 골드 · 마더오브펄', 8500000, '2026-12-05', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html'),
  ('vca-sweet-alhambra-pendant', '반클리프 아펠', 'Van Cleef Sweet Alhambra', '스위트 알함브라 펜던트', '18K 옐로우 골드 · 화이트 마더오브펄', 2850000, '2026-11-18', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html'),
  ('vca-frivole-mini-bracelet', '반클리프 아펠', 'Van Cleef Frivole', '프리볼 브레이슬릿', '미니 모델 · 18K 옐로우 골드 · 다이아몬드', 3180000, '2026-11-18', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html'),
  ('vca-magic-alhambra-long-necklace', '반클리프 아펠', 'Van Cleef Magic Alhambra', '매직 알함브라 롱 네크리스', '1모티브 · 18K 골드', 10900000, '2026-11-18', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/home.html'),
  ('vca-vintage-alhambra-20-motif-mop', '반클리프 아펠', 'Van Cleef Vintage Alhambra Long Necklace', '빈티지 알함브라 롱 네크리스', '20모티브 · 18K 옐로우 골드 · 마더오브펄', 31500000, '2026-12-05', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/e-boutique/gifts/joyful-birthday.html'),
  ('vca-vintage-alhambra-10-motif-onyx', '반클리프 아펠', 'Van Cleef Vintage Alhambra Necklace', '빈티지 알함브라 네크리스', '10모티브 · 18K 옐로우 골드 · 오닉스', 15500000, '2026-12-05', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/e-boutique/gifts/joyful-birthday.html'),
  ('vca-vintage-alhambra-earrings-mop', '반클리프 아펠', 'Van Cleef Vintage Alhambra Earrings', '빈티지 알함브라 이어링', '18K 옐로우 골드 · 마더오브펄 (VCARA44100)', 7550000, '2026-12-05', '주얼리', '가이드', 'https://jewel.bbiyap.com/posts/van-cleef-alhambra-earrings-size-tips-2026/'),
  ('vca-sweet-alhambra-bracelet-mop', '반클리프 아펠', 'Van Cleef Sweet Alhambra Bracelet', '스위트 알함브라 브레이슬릿', '18K 옐로우 골드 · 마더오브펄 (VCARF68800)', 2580000, '2026-12-05', '주얼리', '가이드', 'https://goseecloud.com/vancleef-price/'),
  ('vca-vintage-alhambra-guilloche-pendant', '반클리프 아펠', 'Van Cleef Vintage Alhambra Pendant', '빈티지 알함브라 펜던트', '18K 옐로우 골드 · 기요셰 (VCARP4KL00)', 6800000, '2026-12-05', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/e-boutique/category/creations-in-guilloche.html'),
  ('vca-perlee-signature-ring-yg', '반클리프 아펠', 'Van Cleef Perlée Signature Ring', '뻬를리 시그니처 링', '18K 옐로우 골드 (VCARO3Y600)', 4640000, '2026-12-05', '주얼리', '가이드', 'https://goseecloud.com/vancleef-price/'),
  ('vca-frivole-earrings-mini-diamond', '반클리프 아펠', 'Van Cleef Frivole Earrings', '프리볼 이어링', '미니 모델 · 18K 옐로우 골드 · 다이아몬드', 5350000, '2026-12-05', '주얼리', '공식몰', 'https://www.vancleefarpels.com/kr/ko/e-boutique/gifts/engravable-creations.html'),
  ('tiffany-together-milgrain-3mm', '티파니', 'Tiffany Together Milgrain', '티파니 투게더 밀그레인 밴드 링', '플래티넘 · 두께 3mm', 2470000, '2026-12-04', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/rings/'),
  ('tiffany-t1-ring-rose', '티파니', 'Tiffany T1', '티파니 T T1 링', '로즈 골드 18K', 2900000, '2026-12-04', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/rings/'),
  ('tiffany-t1-ring-rose-diamond', '티파니', 'Tiffany T1', '티파니 T T1 링', '로즈 골드 18K · 다이아몬드 세팅', 4760000, '2026-12-04', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/rings/'),
  ('tiffany-t-smile-pendant', '티파니', 'Tiffany T Smile', '티파니 T 스마일 펜던트', '스몰 · 로즈 골드 · 다이아몬드 세팅', 3490000, '2026-12-04', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/'),
  ('tiffany-lock-ring', '티파니', 'Tiffany Lock', '티파니 락 링', '옐로우 골드 18K', 2230000, '2026-12-04', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/rings/'),
  ('tiffany-hardware-bracelet', '티파니', 'Tiffany Hardware', '티파니 하드웨어 스몰 링크 브레이슬릿', '로즈 골드 18K', 11150000, '2026-12-04', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/'),
  ('tiffany-t-smile-small-bracelet-rose', '티파니', 'Tiffany T Smile Small Bracelet', '티파니 T 스마일 스몰 브레이슬릿', '로즈 골드 18K', 2230000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/bracelets/tiffany-t-18k-rose-gold-bracelets-1366374024.html'),
  ('tiffany-t-smile-bracelet-rose-diamond', '티파니', 'Tiffany T Smile Bracelet', '티파니 T 스마일 브레이슬릿', '로즈 골드 18K · 다이아몬드 세팅', 3050000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/bracelets/'),
  ('tiffany-lock-narrow-bangle', '티파니', 'Tiffany Lock Narrow Bangle', '티파니 락 네로우 뱅글', '로즈·화이트 골드 18K', 8050000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/bracelets/tiffany-lock-18k-rose-gold-and-white-gold-bracelets-1366382983.html'),
  ('tiffany-hardwear-small-link-necklace-silver', '티파니', 'Tiffany HardWear Small Link Necklace', '티파니 하드웨어 스몰 링크 네크리스', '스털링 실버', 4830000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/necklaces-pendants/tiffany-hardwear-sterling-silver-necklaces-pendants-1155175995.html'),
  ('tiffany-hardwear-medium-link-necklace-yellow', '티파니', 'Tiffany HardWear Medium Link Necklace', '티파니 하드웨어 미디엄 링크 네크리스', '옐로우 골드 18K', 29000000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/designers-collections/tiffany-hardwear/'),
  ('tiffany-t1-narrow-hinged-bangle-rose', '티파니', 'Tiffany T1 Narrow Hinged Bangle', '티파니 T T1 네로우 힌지드 뱅글', '로즈 골드 18K', 10350000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/designers-collections/tiffany-t/'),
  ('tiffany-t1-wide-hinged-bangle-rose', '티파니', 'Tiffany T1 Wide Hinged Bangle', '티파니 T T1 와이드 힌지드 뱅글', '로즈 골드 18K', 14100000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/designers-collections/tiffany-t/'),
  ('tiffany-t-narrow-wire-bracelet-yellow', '티파니', 'Tiffany T Narrow Wire Bracelet', '티파니 T 네로우 와이어 브레이슬릿', '옐로우 골드 18K · 미디엄', 4160000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/jewelry/bracelets/tiffany-t-18k-yellow-gold-bracelets-1366369752.html'),
  ('tiffany-t1-circle-pendant-mop', '티파니', 'Tiffany T1 Circle Pendant', '티파니 T T1 써클 펜던트', '옐로우 골드 18K · 화이트 마더오브펄', 2900000, '2026-12-05', '주얼리', '공식몰', 'https://www.tiffany.kr/designers-collections/tiffany-t/'),
  ('hermes-clic-h-pm', '에르메스', 'Hermès Clic H', '클릭 H 브레이슬릿', 'PM · 폭 12mm · 옐로우 골드 도금 (H700001F)', 1260000, '2026-12-04', '주얼리', '공식몰', 'https://www.hermes.com/kr/ko/'),
  ('hermes-heure-h-25', '에르메스', 'Hermès Heure H', 'H 아워 워치', '스몰 모델 · 25mm · 스틸 케이스 · 가죽 스트랩', 5610000, '2026-12-04', '시계', '공식몰', 'https://www.hermes.com/kr/ko/category/timepieces/'),
  ('hermes-heure-h-21', '에르메스', 'Hermès Heure H', 'H 아워 워치', '미니 모델 · 21mm · 스틸 케이스 · 가죽 스트랩', 5330000, '2026-12-04', '시계', '공식몰', 'https://www.hermes.com/kr/ko/category/timepieces/'),
  ('hermes-kelly-watch-mini', '에르메스', 'Hermès Kelly Watch', '켈리 워치', '미니 모델 · 16mm · 스틸', 7300000, '2026-12-04', '시계', '공식몰', 'https://www.hermes.com/kr/ko/category/timepieces/'),
  ('hermes-picotin-18', '에르메스', 'Hermès Picotin Lock', '피코탄 락 18', 'PM · 18×19×13.5cm · 클레망스', 5360000, '2026-06-05', '가방', '매장가', 'https://baguseek.com/ko/에르메스-피코탄18-완벽-가이드'),
  ('hermes-kelly-25', '에르메스', 'Hermès Kelly', '켈리 25', '엡솜 · 셀리에/르투르네', 19160000, '2026-01-05', '가방', '보도', 'https://baguseek.com/ko/에르메스-켈리-가격-가이드-2026'),
  ('hermes-mini-pop-h-necklace', '에르메스', 'Hermès Mini Pop H Pendant', '미니 팝 H 네크리스', '래커 메탈 펜던트 · 체인 40cm (H147992F)', 860000, '2026-12-05', '주얼리', '매장가', 'https://kream.co.kr/products/1023789'),
  ('hermes-mini-pop-h-earrings', '에르메스', 'Hermès Mini Pop H Earrings', '미니 팝 H 이어링', '래커 메탈 · 스터드 (H608002F)', 900000, '2026-12-05', '주얼리', '매장가', 'https://www.kylux.co.kr/products/%EC%97%90%EB%A5%B4%EB%A9%94%EC%8A%A4-%EB%AF%B8%EB%8B%88-%ED%8C%9D-%EC%95%84%EC%8A%88-%EC%9D%B4%EC%96%B4%EB%A7%81-h608002-%EA%B7%80%EA%B1%B8%EC%9D%B4'),
  ('hermes-chaine-d-ancre-bracelet-small-silver', '에르메스', 'Hermès Chaine d''Ancre Bracelet', '샹달 브레이슬릿', '스몰 모델 · 스털링 실버 925 (H101993Bv00)', 2350000, '2026-12-05', '주얼리', '가이드', 'https://m.blog.naver.com/m_ing_ju/224378020553'),
  ('hermes-chaine-d-ancre-punk-bracelet', '에르메스', 'Hermès Chaine d''ancre Punk Bracelet', '샹달 펑크 브레이슬릿', '스털링 실버 925 (H124406Bv00)', 2460000, '2026-12-05', '주얼리', '공식몰', 'https://www.hermes.com/kr/ko/category/jewelry/collections/chaine-d-ancre/'),
  ('hermes-chaine-d-ancre-enchainee-ring-small', '에르메스', 'Hermès Chaine d''ancre Enchainee Ring', '샹달 앙셰네 링', '스몰 모델 · 18K 옐로우 골드 (H120646Bv00)', 16890000, '2026-12-05', '주얼리', '공식몰', 'https://www.hermes.com/kr/ko/category/jewelry/collections/chaine-d-ancre/'),
  ('hermes-picotin-22', '에르메스', 'Hermès Picotin Lock 22', '피코탄 락 22', 'MM · 22×21×17cm · 클레망스', 5750000, '2026-12-05', '가방', '가이드', 'https://baguseek.com/ko/complete-guide-to-hermes-picotin'),
  ('hermes-garden-party-30-canvas', '에르메스', 'Hermès Garden Party 30', '가든파티 30', '30×21×13cm · 오피시에 캔버스 + 네곤다 (H051551CKBW)', 4440000, '2026-12-05', '가방', '공식몰', 'https://www.hermes.com/kr/ko/product/garden-party-30-%EB%B0%B1-H051551CKBW/'),
  ('hermes-garden-party-30-leather', '에르메스', 'Hermès Garden Party 30', '가든파티 30', '30×21×13cm · 올 네곤다 카프스킨', 6430000, '2026-12-05', '가방', '가이드', 'https://baguseek.com/ko/complete-guide-to-hermes-garden-party'),
  ('hermes-garden-party-36-canvas', '에르메스', 'Hermès Garden Party 36', '가든파티 36', '36×26×17cm · 캔버스 + 네곤다', 4850000, '2026-12-05', '가방', '가이드', 'https://baguseek.com/ko/complete-guide-to-hermes-garden-party'),
  ('bvlgari-bzero1-necklace', '불가리', 'Bvlgari B.zero1', '비제로원 네크리스', '미니 · 18K 로즈 골드', 3550000, '2026-12-04', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/비제로원'),
  ('bvlgari-bzero1-ring-3band', '불가리', 'Bvlgari B.zero1', '비제로원 링', '3밴드 · 18K 로즈 골드 (335930)', 4630000, '2026-12-04', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/335930.html'),
  ('bvlgari-bzero1-bracelet', '불가리', 'Bvlgari B.zero1', '비제로원 브레이슬릿', '18K 로즈 골드', 7200000, '2026-12-04', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/비제로원'),
  ('bvlgari-divas-dream-necklace', '불가리', 'Bvlgari Divas'' Dream', '디바스 드림 네크리스', '18K 로즈 골드', 3940000, '2026-12-04', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/디바스-드림'),
  ('bvlgari-divas-dream-bracelet', '불가리', 'Bvlgari Divas'' Dream', '디바스 드림 브레이슬릿', '18K 로즈 골드', 2790000, '2026-12-04', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/디바스-드림'),
  ('bvlgari-serpenti-viper-bracelet', '불가리', 'Bvlgari Serpenti Viper', '세르펜티 바이퍼 브레이슬릿', '18K 골드', 20000000, '2026-12-04', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/세르펜티'),
  ('bvlgari-bzero1-ring-1band-rose', '불가리', 'Bvlgari B.zero1 Ring', '비제로원 링', '1밴드 · 18K 로즈 골드 (AN852422)', 2880000, '2026-12-05', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/B-zero1-1-bands-AN852422.html'),
  ('bvlgari-bzero1-ring-1band-white', '불가리', 'Bvlgari B.zero1 Ring', '비제로원 링', '1밴드 · 18K 화이트 골드 (AN852423)', 3020000, '2026-12-05', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/B-zero1-1-bands-AN852423.html'),
  ('bvlgari-divas-dream-earrings-mop', '불가리', 'Bvlgari Divas'' Dream Earrings', '디바스 드림 이어링', '18K 옐로우 골드 · 마더오브펄 · 다이아몬드 0.07ct (357513)', 5350000, '2026-12-05', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/이어링/디바스-드림-이어링-옐로우-골드-357513'),
  ('bvlgari-divas-dream-mini-necklace', '불가리', 'Bvlgari Divas'' Dream Mini Necklace', '디바스 드림 미니 네크리스', '18K 골드', 2640000, '2026-12-05', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/디바스-드림'),
  ('bvlgari-serpenti-viper-ring-yg', '불가리', 'Bvlgari Serpenti Viper Ring', '세르펜티 바이퍼 링', '18K 옐로우 골드 (AN860542)', 4070000, '2026-12-05', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/product/AN860542'),
  ('bvlgari-serpenti-viper-necklace-yg', '불가리', 'Bvlgari Serpenti Viper Necklace', '세르펜티 바이퍼 네크리스', '18K 골드', 8600000, '2026-12-05', '주얼리', '공식몰', 'https://www.bulgari.com/ko-kr/주얼리/세르펜티'),
  ('damiani-belle-epoque-necklace-diamond', '다미아니', 'Damiani Belle Époque', '벨 에포크 네크리스', '18K 핑크 골드 · 다이아몬드 세팅', 6490000, '2026-12-04', '주얼리', '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque'),
  ('damiani-belle-epoque-necklace-16x20', '다미아니', 'Damiani Belle Époque', '벨 에포크 네크리스', '16×20mm · 18K 핑크 골드', 6290000, '2026-12-04', '주얼리', '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque'),
  ('damiani-belle-epoque-reel-ring', '다미아니', 'Damiani Belle Époque Reel', '벨 에포크 릴 링', '폭 8.3mm · 18K 옐로우 골드', 5120000, '2026-12-04', '주얼리', '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque'),
  ('damiani-belle-epoque-reel-ring-diamond', '다미아니', 'Damiani Belle Époque Reel', '벨 에포크 릴 링', '폭 8.3mm · 18K 핑크 골드 · 다이아몬드', 10490000, '2026-12-04', '주얼리', '공식몰', 'https://www.damiani.com/ko_kr/jewelry/belle-epoque'),
  ('damiani-mimosa-ring', '다미아니', 'Damiani Mimosa', '미모사 링', '18K 핑크 골드 · 다이아몬드 세팅', 4490000, '2026-12-04', '주얼리', '공식몰', 'https://www.damiani.com/ko_kr/jewelry/mimosa'),
  ('damiani-d-side-wedding-band-yg', '다미아니', 'Damiani D.Side Wedding Band', 'D.Side 웨딩 밴드', '3.40mm · 18K 옐로우 골드 · 다이아몬드 세팅', 3700000, '2026-12-05', '주얼리', '공식몰', 'https://www.damiani.com/ko_kr/engagement-and-bridal/d-side'),
  ('damiani-d-side-ring-wg-diamond', '다미아니', 'Damiani D.Side Ring', 'D.Side 링', '18K 화이트 골드 · 다이아몬드 세팅', 4020000, '2026-12-05', '주얼리', '공식몰', 'https://www.damiani.com/ko_kr/engagement-and-bridal/d-side'),
  ('rolex-submariner-date-126610ln', '롤렉스', 'Rolex Submariner Date', '서브마리너 데이트', '레퍼런스 126610LN · 41mm · 오이스터스틸', 17500000, '2026-12-04', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/submariner/m126610ln-0001'),
  ('rolex-submariner-124060', '롤렉스', 'Rolex Submariner', '서브마리너', '레퍼런스 124060 · 41mm · 오이스터스틸', 15540000, '2026-12-04', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/submariner/all-models'),
  ('rolex-daytona-steel', '롤렉스', 'Rolex Cosmograph Daytona', '코스모그래프 데이토나', '40mm · 오이스터스틸', 25990000, '2026-12-04', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/cosmograph-daytona/all-models'),
  ('rolex-datejust-36-steel', '롤렉스', 'Rolex Datejust 36', '데이트저스트 36', '36mm · 오이스터스틸', 12570000, '2026-12-04', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/datejust/all-models'),
  ('rolex-datejust-41-steel', '롤렉스', 'Rolex Datejust 41', '데이트저스트 41', '41mm · 오이스터스틸', 13760000, '2026-12-04', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/datejust/all-models'),
  ('rolex-gmt-master-ii', '롤렉스', 'Rolex GMT-Master II', 'GMT-마스터 II', '40mm · 오이스터스틸', 18170000, '2026-12-04', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/gmt-master-ii/all-models'),
  ('rolex-explorer-36', '롤렉스', 'Rolex Explorer 36', '익스플로러 36', '레퍼런스 124270 · 36mm · 오이스터스틸', 12230000, '2026-12-05', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/explorer/m124270-0001'),
  ('rolex-explorer-40', '롤렉스', 'Rolex Explorer 40', '익스플로러 40', '레퍼런스 224270 · 40mm · 오이스터스틸', 12910000, '2026-12-05', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/explorer/all-models'),
  ('rolex-lady-datejust-28-steel', '롤렉스', 'Rolex Lady-Datejust 28', '레이디-데이트저스트 28', '28mm · 오이스터스틸', 12060000, '2026-12-05', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/lady-datejust/all-models'),
  ('rolex-lady-datejust-28-two-tone-diamond', '롤렉스', 'Rolex Lady-Datejust 28', '레이디-데이트저스트 28', '28mm · 오이스터스틸-옐로우 골드 · 다이아몬드 다이얼 (m279173-0003)', 24290000, '2026-12-05', '시계', '공식몰', 'https://www.rolex.com/ko-kr/watches/lady-datejust/m279173-0003'),
  ('lv-speedy-bandouliere-25', '루이비통', 'Louis Vuitton Speedy Bandoulière 25', '스피디 반둘리에 25', '25×19×15cm · 모노그램 코팅 캔버스', 2880000, '2026-10-15', '가방', '공식몰', 'https://view.mk.co.kr/life/article/285301/'),
  ('lv-alma-bb', '루이비통', 'Louis Vuitton Alma BB', '알마 BB', '23.5×17.5×11.5cm · 모노그램', 2880000, '2026-10-15', '가방', '공식몰', 'https://view.mk.co.kr/life/article/285301/'),
  ('lv-neverfull-mm', '루이비통', 'Louis Vuitton Neverfull MM', '네버풀 MM', '47×28×14cm · 모노그램', 2900000, '2026-10-15', '가방', '공식몰', 'https://view.mk.co.kr/life/article/285301/'),
  ('lv-capucines-mini', '루이비통', 'Louis Vuitton Capucines Mini', '카퓌신 미니', '21×14×8cm · 송아지 가죽', 9380000, '2026-02-10', '가방', '보도', 'https://www.mk.co.kr/news/economy/11958935'),
  ('lv-pochette-metis', '루이비통', 'Louis Vuitton Pochette Métis', '포셰트 메티스', '25×19×7cm · 모노그램 (M40780)', 3470000, '2026-12-04', '가방', '매장가', 'https://kr.louisvuitton.com/kor-kr/homepage'),
  ('lv-onthego-pm', '루이비통', 'Louis Vuitton OnTheGo PM', '온더고 PM', '25×19×11.5cm · 모노그램 캔버스 (M46373)', 4640000, '2026-12-05', '가방', '공식몰', 'https://kr.louisvuitton.com/kor-kr/products/onthego-pm-monogram-canvas-nvprod4230114v/M46373'),
  ('lv-onthego-mm', '루이비통', 'Louis Vuitton OnTheGo MM', '온더고 MM', '35×27×14cm · 모노그램 캔버스', 4710000, '2026-12-05', '가방', '가이드', 'https://sensitive-room.co.kr/153'),
  ('lv-nano-speedy-monogram', '루이비통', 'Louis Vuitton Nano Speedy', '나노 스피디', '16×10×7.5cm · 모노그램 (M81085)', 2870000, '2026-12-05', '가방', '가이드', 'https://goseecloud.com/louis-vuitton-speedy-25-price/'),
  ('lv-speedy-bandouliere-20', '루이비통', 'Louis Vuitton Speedy Bandoulière 20', '스피디 반둘리에 20', '20.5×13.5×12cm · 모노그램 (M13039)', 3400000, '2026-12-05', '가방', '가이드', 'https://goseecloud.com/louis-vuitton-speedy-25-price/'),
  ('lv-speedy-bandouliere-30', '루이비통', 'Louis Vuitton Speedy Bandoulière 30', '스피디 반둘리에 30', '30×21×17cm · 모노그램 (M46980)', 2970000, '2026-12-05', '가방', '가이드', 'https://goseecloud.com/louis-vuitton-speedy-25-price/'),
  ('dior-lady-dior-mini', '디올', 'Dior Lady Dior', '레이디 디올 미니 백', '17×15×7cm · 블랙 페이턴트 까나쥬 (M0505OWCB)', 7500000, '2026-12-04', '가방', '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags'),
  ('dior-lady-dior-chain-mini', '디올', 'Dior Lady Dior Chain', '레이디 디올 체인 백 미니', '블랙 까나쥬 램스킨 (M0505OUQA)', 7900000, '2026-12-04', '가방', '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags'),
  ('dior-book-tote-medium', '디올', 'Dior Book Tote', '디올 북 토트 백', '미디엄 · 36×27.5×16.5cm · 블루 디올 오블리크 자카드', 5300000, '2026-12-04', '가방', '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags/dior-book-tote'),
  ('dior-book-tote-mini', '디올', 'Dior Book Tote', '디올 북 토트 미니 백', '21.5×13×7.5cm · 블랙 매크로까나쥬', 4100000, '2026-12-04', '가방', '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/bags/dior-book-tote'),
  ('dior-oblique-ring', '디올', 'Dior Oblique Ring', '디올 오블리크 반지', '실버 피니시 메탈 · 크리스탈', 580000, '2026-12-04', '주얼리', '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/fashion-jewellery/rings'),
  ('dior-lady-dior-medium', '디올', 'Dior Lady Dior Medium', '레이디 디올 백 미디엄', '24×21×12cm · 블랙 까나쥬 램스킨 (M0565OUQA_M900)', 9600000, '2026-12-05', '가방', '공식몰', 'https://www.dior.com/ko_kr/fashion/products/M0565OUQA_M900'),
  ('dior-caro-medium', '디올', 'Dior Caro Medium', '디올 카로 미디엄 백', '까나쥬 송아지 가죽', 6200000, '2026-12-05', '가방', '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/dior-caro'),
  ('dior-miss-caro-mini', '디올', 'Dior Miss Caro Mini', '미스 카로 미니 백', '매크로까나쥬 양가죽', 4600000, '2026-12-05', '가방', '공식몰', 'https://www.dior.com/ko_kr/fashion/womens-fashion/dior-caro'),
  ('gucci-bamboo-1947-mini', '구찌', 'Gucci Bamboo 1947', '구찌 뱀부 1947 미니백', '17.5×11.5×6cm · 블랙 그레이니 레더', 6000000, '2026-12-04', '가방', '공식몰', 'https://www.gucci.com/kr/ko/'),
  ('gucci-horsebit-1955-medium', '구찌', 'Gucci Horsebit 1955', '홀스빗 1955 미디엄 숄더백', '25×18×8cm · GG 수프림', 4300000, '2026-12-04', '가방', '공식몰', 'https://www.gucci.com/kr/ko/'),
  ('gucci-gg-marmont-mini', '구찌', 'Gucci GG Marmont', 'GG 마몽 미니 숄더백', '16.5×9.5×4.5cm · 마틀라세 레더', 2430000, '2026-12-04', '가방', '공식몰', 'https://www.gucci.com/kr/ko/'),
  ('gucci-mercato-small-tote', '구찌', 'Gucci Mercato', '메르카토 스몰 토트백', '레더 토트', 3500000, '2026-12-03', '가방', '보도', 'https://www.ajunews.com/view/20261203102423833'),
  ('gucci-jackie-1961-mini', '구찌', 'Gucci Jackie 1961 Mini Bag', '재키 1961 미니백', '19×13×3cm · 레더 (637091)', 3100000, '2026-12-05', '가방', '매장가', 'https://www.koibito.co.kr/product_view.html?no=598866'),
  ('gucci-ophidia-mini-shoulder', '구찌', 'Gucci Ophidia Mini Shoulder Bag', '오피디아 미니 숄더백', 'GG 수프림', 1220000, '2026-12-05', '가방', '공식몰', 'https://www.gucci.com/kr/ko/pr/women/handbags/mini-bags-for-women/ophidia-mini-bag-p-764960K9GSG8367'),
  ('gucci-ophidia-small-shoulder', '구찌', 'Gucci Ophidia Small Shoulder Bag', '오피디아 스몰 숄더백', 'GG 수프림', 2380000, '2026-12-05', '가방', '공식몰', 'https://www.gucci.com/kr/ko/pr/women/handbags/mini-bags-for-women/ophidia-small-shoulder-bag-p-841341FAE0J9867'),
  ('boucheron-quatre-classique-xs-ring', '부쉐론', 'Boucheron Quatre Classique XS Ring', '콰트로 클래식 XS 링', '3색 18K 골드 · 브라운 PVD · 다이아몬드 0.13ct (JRG03330)', 7370000, '2026-12-05', '주얼리', '공식몰', 'https://www.boucheron.com/ko/jewelry/jewelry-collection/quatre/quatre-classique.html'),
  ('boucheron-quatre-classique-large-ring', '부쉐론', 'Boucheron Quatre Classique Large Ring', '콰트로 클래식 라지 링', '3색 18K 골드 · 브라운 PVD (JRG00257)', 10600000, '2026-12-05', '주얼리', '공식몰', 'https://www.boucheron.com/ko/quatre-classique-large-ring-classique-jrg00257.html'),
  ('boucheron-quatre-classique-wedding-band', '부쉐론', 'Boucheron Quatre Classique Wedding Band', '콰트로 클래식 웨딩 밴드', '3색 18K 골드 (JAL00175)', 3250000, '2026-12-05', '주얼리', '공식몰', 'https://www.boucheron.com/ko/jewelry/jewelry-collection/quatre/quatre-classique.html'),
  ('boucheron-serpent-boheme-pendant-xs-yg', '부쉐론', 'Boucheron Serpent Bohème Pendant XS', '쎄뻥 보헴 펜던트 XS 모티브', '18K 옐로우 골드 (JPN00003)', 4560000, '2026-12-05', '주얼리', '가이드', 'https://jewel.bbiyap.com/posts/boucheron-serpent-boheme-necklace-tips-2026/'),
  ('boucheron-serpent-boheme-pendant-xs-mop', '부쉐론', 'Boucheron Serpent Bohème Pendant XS', '쎄뻥 보헴 펜던트 XS 모티브', '18K 옐로우 골드 · 화이트 마더오브펄 (JPN00626)', 3060000, '2026-12-05', '주얼리', '가이드', 'https://jewel.bbiyap.com/posts/boucheron-serpent-boheme-necklace-tips-2026/')
on conflict (id) do update set
  brand         = excluded.brand,
  en            = excluded.en,
  name          = excluded.name,
  spec          = excluded.spec,
  current_price = excluded.current_price,
  checked_at    = excluded.checked_at,
  category      = excluded.category,
  basis         = excluded.basis,
  source        = excluded.source,
  updated_at    = now();

-- ---------------------------------------------------------------------------
-- 8. 위시리스트 정가 열(선택) — '정가 다시 검색' 결과 저장용
--    (앱은 이 열이 있을 때만 위시리스트에 정가를 저장합니다)
-- ---------------------------------------------------------------------------
alter table public.wishlist add column if not exists current_price bigint;
alter table public.wishlist add column if not exists price_source  text;
alter table public.wishlist add column if not exists source_url    text;
alter table public.wishlist add column if not exists last_checked  date;

-- ---------------------------------------------------------------------------
-- 9. 확인
-- ---------------------------------------------------------------------------
-- select count(*) as items from public.catalog_items;                 -- 134
-- select * from public.worthique_admins;                              -- 관리자 이메일
-- select brand, count(*) from public.catalog_items group by brand order by brand;
-- select * from public.catalog_price_history order by created_at desc limit 20;
