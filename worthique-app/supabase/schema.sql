-- ============================================================================
-- Worthique (워티크) — Supabase schema v1
-- 대상: 다중 사용자 모바일 앱 (모바일 웹 + Capacitor Android)
-- 리전: 대한민국 서울 (ap-northeast-2) 권장
--
-- 실행 방법
--   1) Supabase 대시보드 > SQL Editor 에 이 파일 전체를 붙여 넣고 Run
--   2) 여러 번 실행해도 안전하도록 작성했습니다(idempotent).
--
-- 이 파일이 만드는 것
--   · profiles         사용자 프로필(닉네임·알림 마스터)
--   · items            보석함 제품
--   · item_documents   영수증·보증서 (제품당 여러 장)
--   · wishlist         위시리스트
--   · price_history    제품별 정가 이력(그래프 원천)
--   · alerts           앱 내 가격 인상 알림함
--   · RLS 정책(모든 표: auth.uid() = user_id)
--   · Storage 비공개 버킷 worthique-photos + 본인 폴더만 접근하는 정책
--   · delete_my_account() RPC — 앱 안에서 계정과 데이터를 즉시 삭제
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. 확장
-- ---------------------------------------------------------------------------
create extension if not exists "pgcrypto";   -- gen_random_uuid()

-- ---------------------------------------------------------------------------
-- 1. 공통 함수: updated_at 자동 갱신
-- ---------------------------------------------------------------------------
create or replace function public.worthique_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. profiles — 사용자 프로필
--    auth.users 와 1:1. 계정 삭제 시 cascade 로 함께 사라집니다.
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  nickname      text,
  alert_master  boolean not null default true,   -- 설정 > 가격 인상 알림 마스터 토글
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- 가입 시 프로필 자동 생성 (구글 이름 → 닉네임)
create or replace function public.worthique_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, nickname)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      '워티크 사용자'
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists worthique_on_auth_user_created on auth.users;
create trigger worthique_on_auth_user_created
  after insert on auth.users
  for each row execute function public.worthique_handle_new_user();

-- ---------------------------------------------------------------------------
-- 3. items — 보석함 제품
-- ---------------------------------------------------------------------------
create table if not exists public.items (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  brand           text not null,
  name            text not null,
  spec            text,                          -- 스펙/모델번호 (예: B6040517, 17호)
  purchase_date   date not null default current_date,
  purchase_price  integer not null check (purchase_price >= 0),
  current_price   integer check (current_price >= 0),   -- 현재 공식 정가(원). 미확인이면 null
  purchase_place  text,
  memo            text,
  photo_path      text,                          -- Storage 경로: {user_id}/items/{item_id}/cover.jpg
  price_source    text,                          -- '공식 홈페이지' | '직접 입력' | '미확인'
  source_url      text,                          -- 가격 출처 URL
  last_checked    date,                          -- 마지막 가격 확인일
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists items_user_id_idx on public.items (user_id);
create index if not exists items_user_purchase_idx on public.items (user_id, purchase_date desc);

drop trigger if exists items_touch_updated_at on public.items;
create trigger items_touch_updated_at
  before update on public.items
  for each row execute function public.worthique_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 4. item_documents — 영수증·보증서 (제품당 여러 장)
-- ---------------------------------------------------------------------------
create table if not exists public.item_documents (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.items (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  doc_type    text not null default 'receipt'
              check (doc_type in ('receipt', 'warranty', 'certificate', 'repair', 'other')),
  file_path   text not null,                     -- Storage 경로: {user_id}/items/{item_id}/docs/{uuid}.jpg
  note        text,
  created_at  timestamptz not null default now()
);

create index if not exists item_documents_item_idx on public.item_documents (item_id);
create index if not exists item_documents_user_idx on public.item_documents (user_id);

-- ---------------------------------------------------------------------------
-- 5. wishlist — 위시리스트
-- ---------------------------------------------------------------------------
create table if not exists public.wishlist (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  brand          text not null,
  name           text not null,
  spec           text,
  photo_path     text,
  alert_enabled  boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists wishlist_user_id_idx on public.wishlist (user_id);

drop trigger if exists wishlist_touch_updated_at on public.wishlist;
create trigger wishlist_touch_updated_at
  before update on public.wishlist
  for each row execute function public.worthique_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 6. price_history — 제품별 정가 이력 (상세 화면 그래프)
-- ---------------------------------------------------------------------------
create table if not exists public.price_history (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.items (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  price        integer not null check (price >= 0),
  source       text not null default '직접 입력',
  source_url   text,
  recorded_on  date not null default current_date,
  created_at   timestamptz not null default now()
);

create index if not exists price_history_item_idx on public.price_history (item_id, recorded_on asc);
create index if not exists price_history_user_idx on public.price_history (user_id);

-- ---------------------------------------------------------------------------
-- 7. alerts — 앱 내 알림함
-- ---------------------------------------------------------------------------
create table if not exists public.alerts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  item_id     uuid references public.items (id) on delete cascade,
  title       text not null,
  body        text,
  change_pct  numeric(6, 2),
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists alerts_user_idx on public.alerts (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 8. 권한 (GRANT)
--    anon 에게는 아무 권한도 주지 않습니다. 로그인 사용자만 자기 행에 접근합니다.
-- ---------------------------------------------------------------------------
revoke all on public.profiles        from anon;
revoke all on public.items           from anon;
revoke all on public.item_documents  from anon;
revoke all on public.wishlist        from anon;
revoke all on public.price_history   from anon;
revoke all on public.alerts          from anon;

grant select, insert, update, delete on public.profiles       to authenticated;
grant select, insert, update, delete on public.items          to authenticated;
grant select, insert, update, delete on public.item_documents to authenticated;
grant select, insert, update, delete on public.wishlist       to authenticated;
grant select, insert, update, delete on public.price_history  to authenticated;
grant select, insert, update, delete on public.alerts         to authenticated;

-- ---------------------------------------------------------------------------
-- 9. RLS — 모든 표에서 본인 행만
-- ---------------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.items          enable row level security;
alter table public.item_documents enable row level security;
alter table public.wishlist       enable row level security;
alter table public.price_history  enable row level security;
alter table public.alerts         enable row level security;

-- profiles ------------------------------------------------------------------
drop policy if exists "profiles: read own"   on public.profiles;
drop policy if exists "profiles: insert own" on public.profiles;
drop policy if exists "profiles: update own" on public.profiles;
drop policy if exists "profiles: delete own" on public.profiles;

create policy "profiles: read own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "profiles: insert own" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id);

create policy "profiles: update own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "profiles: delete own" on public.profiles
  for delete to authenticated
  using ((select auth.uid()) = id);

-- items ---------------------------------------------------------------------
drop policy if exists "items: read own"   on public.items;
drop policy if exists "items: insert own" on public.items;
drop policy if exists "items: update own" on public.items;
drop policy if exists "items: delete own" on public.items;

create policy "items: read own" on public.items
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "items: insert own" on public.items
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "items: update own" on public.items
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "items: delete own" on public.items
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- item_documents ------------------------------------------------------------
drop policy if exists "item_documents: read own"   on public.item_documents;
drop policy if exists "item_documents: insert own" on public.item_documents;
drop policy if exists "item_documents: update own" on public.item_documents;
drop policy if exists "item_documents: delete own" on public.item_documents;

create policy "item_documents: read own" on public.item_documents
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "item_documents: insert own" on public.item_documents
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.items i
      where i.id = item_id and i.user_id = (select auth.uid())
    )
  );

create policy "item_documents: update own" on public.item_documents
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "item_documents: delete own" on public.item_documents
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- wishlist ------------------------------------------------------------------
drop policy if exists "wishlist: read own"   on public.wishlist;
drop policy if exists "wishlist: insert own" on public.wishlist;
drop policy if exists "wishlist: update own" on public.wishlist;
drop policy if exists "wishlist: delete own" on public.wishlist;

create policy "wishlist: read own" on public.wishlist
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "wishlist: insert own" on public.wishlist
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "wishlist: update own" on public.wishlist
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "wishlist: delete own" on public.wishlist
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- price_history -------------------------------------------------------------
drop policy if exists "price_history: read own"   on public.price_history;
drop policy if exists "price_history: insert own" on public.price_history;
drop policy if exists "price_history: update own" on public.price_history;
drop policy if exists "price_history: delete own" on public.price_history;

create policy "price_history: read own" on public.price_history
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "price_history: insert own" on public.price_history
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.items i
      where i.id = item_id and i.user_id = (select auth.uid())
    )
  );

create policy "price_history: update own" on public.price_history
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "price_history: delete own" on public.price_history
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- alerts --------------------------------------------------------------------
drop policy if exists "alerts: read own"   on public.alerts;
drop policy if exists "alerts: insert own" on public.alerts;
drop policy if exists "alerts: update own" on public.alerts;
drop policy if exists "alerts: delete own" on public.alerts;

create policy "alerts: read own" on public.alerts
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "alerts: insert own" on public.alerts
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "alerts: update own" on public.alerts
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "alerts: delete own" on public.alerts
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 10. Storage — 비공개 버킷 worthique-photos
--     경로 규칙: {auth.uid()}/items/{item_id}/cover.jpg
--                {auth.uid()}/items/{item_id}/docs/{uuid}.jpg
--     첫 번째 폴더가 곧 사용자 id 입니다. 남의 폴더는 읽지도 쓰지도 못합니다.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'worthique-photos',
  'worthique-photos',
  false,
  5242880,  -- 5MB
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];

drop policy if exists "worthique photos: read own"   on storage.objects;
drop policy if exists "worthique photos: insert own" on storage.objects;
drop policy if exists "worthique photos: update own" on storage.objects;
drop policy if exists "worthique photos: delete own" on storage.objects;

create policy "worthique photos: read own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'worthique-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "worthique photos: insert own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'worthique-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "worthique photos: update own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'worthique-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'worthique-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "worthique photos: delete own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'worthique-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- 11. 계정 삭제 RPC
--     설정 > 계정 > 계정 삭제 에서 호출합니다.
--     개인정보처리방침(회원 탈퇴 시 즉시 삭제)에 맞춰
--     사진 파일 → auth.users 행(나머지 표는 cascade) 순서로 지웁니다.
-- ---------------------------------------------------------------------------
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  -- 1) 내 폴더의 사진·서류 먼저 삭제
  delete from storage.objects
  where bucket_id = 'worthique-photos'
    and (storage.foldername(name))[1] = uid::text;

  -- 2) 계정 삭제 → profiles / items / item_documents / wishlist /
  --    price_history / alerts 는 on delete cascade 로 함께 삭제
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------------
-- 12. 확인용 (선택)
-- ---------------------------------------------------------------------------
-- select tablename, rowsecurity from pg_tables where schemaname = 'public';
-- select id, public from storage.buckets where id = 'worthique-photos';
