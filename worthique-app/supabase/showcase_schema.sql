-- ============================================================================
-- Worthique (워티크) — 보석함 구경(Showcase) 스키마
-- ----------------------------------------------------------------------------
-- 다른 소장가가 '자랑하기'를 켠 보석함만 익명으로 구경하고 좋아요를 남기는 피드입니다.
--
--   · jewelry_showcases : 공개된 보석함 한 사람당 한 줄 (닉네임·테마·배치·브랜드)
--   · showcase_likes    : 누가 어떤 보석함에 좋아요를 눌렀는지
--   · Storage 버킷 showcase-photos : 자랑하기를 켠 제품 사진의 '공개본'
--     (원본은 비공개 버킷 worthique-photos 에 있고, 자랑하기를 켤 때만 공개본을 복사합니다)
--
-- 개인정보 원칙
--   · items 에는 브랜드(brand) · 사진 주소(photo) · 실크 위 자리(x·y·w·r·z)만 담깁니다.
--     금액·구매가·상승률·이름·이메일은 애초에 저장되지 않습니다.
--   · is_public 기본값은 false — 사용자가 직접 켜야 피드에 올라갑니다(opt-in).
--
-- 실행 방법
--   Supabase 대시보드 → SQL Editor → 아래 전체를 붙여 넣고 Run.
--   여러 번 실행해도 안전합니다(if not exists / drop policy if exists).
-- ============================================================================


-- ---------------------------------------------------------------- 1. 테이블
create table if not exists public.jewelry_showcases (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  nickname    text not null default '익명의 소장가',
  theme       text not null default 'ivory' check (theme in ('ivory', 'dark')),
  items       jsonb not null default '[]'::jsonb,
  brands      text[] not null default '{}',
  item_count  integer not null default 0,
  box_ar      numeric not null default 1.16,
  is_public   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint jewelry_showcases_user_key unique (user_id),
  constraint jewelry_showcases_items_array check (jsonb_typeof(items) = 'array')
);

comment on table public.jewelry_showcases is '보석함 구경 — 자랑하기를 켠 사용자의 익명 보석함(한 사람당 한 줄)';
comment on column public.jewelry_showcases.items is '실크 위 배치: [{brand, photo, x, y, w, r, z}] — 금액·실명 없음';
comment on column public.jewelry_showcases.is_public is '기본 false(비공개). 사용자가 자랑하기를 켜야 true';
comment on column public.jewelry_showcases.box_ar is '실크 화보의 세로 비율(높이/폭). 피드 카드가 같은 비율로 보이게';

-- 이미 표를 만든 적이 있어도 안전하게 컬럼을 더합니다.
alter table public.jewelry_showcases
  add column if not exists box_ar numeric not null default 1.16;

create index if not exists jewelry_showcases_feed_idx
  on public.jewelry_showcases (is_public, updated_at desc);


create table if not exists public.showcase_likes (
  showcase_id uuid not null references public.jewelry_showcases (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (showcase_id, user_id)
);

comment on table public.showcase_likes is '보석함 구경 좋아요 — 한 사람이 한 보석함에 한 번만';

create index if not exists showcase_likes_showcase_idx
  on public.showcase_likes (showcase_id);


-- ------------------------------------------------------------ 2. 권한 · RLS 정책
grant select on public.jewelry_showcases to anon;
grant select, insert, update, delete on public.jewelry_showcases to authenticated;
grant select on public.showcase_likes to anon;
grant select, insert, delete on public.showcase_likes to authenticated;

alter table public.jewelry_showcases enable row level security;
alter table public.showcase_likes    enable row level security;

drop policy if exists "showcases: read public or own" on public.jewelry_showcases;
drop policy if exists "showcases: insert own"         on public.jewelry_showcases;
drop policy if exists "showcases: update own"         on public.jewelry_showcases;
drop policy if exists "showcases: delete own"         on public.jewelry_showcases;

-- 공개된 보석함은 누구나, 내 것은 비공개여도 내가 읽을 수 있습니다.
create policy "showcases: read public or own" on public.jewelry_showcases
  for select to anon, authenticated
  using (is_public or user_id = (select auth.uid()));

create policy "showcases: insert own" on public.jewelry_showcases
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "showcases: update own" on public.jewelry_showcases
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "showcases: delete own" on public.jewelry_showcases
  for delete to authenticated
  using (user_id = (select auth.uid()));


drop policy if exists "showcase likes: read all"  on public.showcase_likes;
drop policy if exists "showcase likes: insert own" on public.showcase_likes;
drop policy if exists "showcase likes: delete own" on public.showcase_likes;

create policy "showcase likes: read all" on public.showcase_likes
  for select to anon, authenticated
  using (true);

create policy "showcase likes: insert own" on public.showcase_likes
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "showcase likes: delete own" on public.showcase_likes
  for delete to authenticated
  using (user_id = (select auth.uid()));


-- ------------------------------------------ 3. 공개 사진 버킷 (자랑하기 사진)
-- 자랑하기를 켠 제품 사진만 이 버킷으로 복사됩니다. 공개 버킷이라
-- public URL 로 누구나 읽을 수 있고, 쓰기는 자기 폴더({auth.uid()}/...)만 가능합니다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'showcase-photos',
  'showcase-photos',
  true,
  3145728,  -- 3MB
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 3145728,
      allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

drop policy if exists "showcase photos: read public" on storage.objects;
drop policy if exists "showcase photos: insert own" on storage.objects;
drop policy if exists "showcase photos: update own" on storage.objects;
drop policy if exists "showcase photos: delete own" on storage.objects;

create policy "showcase photos: read public" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'showcase-photos');

create policy "showcase photos: insert own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'showcase-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "showcase photos: update own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'showcase-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'showcase-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "showcase photos: delete own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'showcase-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );


-- ------------------------------------------------- 4. 실행 확인 (참고용)
-- select id, nickname, item_count, is_public, updated_at from public.jewelry_showcases order by updated_at desc;
-- select showcase_id, count(*) from public.showcase_likes group by showcase_id;
-- select id, public from storage.buckets where id = 'showcase-photos';
