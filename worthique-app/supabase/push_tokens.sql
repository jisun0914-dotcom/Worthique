-- ============================================================================
-- 워티크 (kr.worthique.app) — 🔔 정가 인상 푸시 알림 토큰
-- 실행: Supabase 대시보드 → SQL Editor → New query → 이 파일 전체 붙여 넣고 Run
--       (또는 Management API /v1/projects/<ref>/database/query)
--       여러 번 실행해도 안전합니다(idempotent).
--
-- 만드는 것
--   · push_tokens   폰 하나가 가진 FCM 토큰 한 줄 (누구 · 토큰 · 플랫폼)
--   · RLS           내 토큰만 읽고 쓰고 지울 수 있어요 (남의 토큰은 볼 수 없습니다)
--
-- 쓰는 곳
--   · 앱(안드로이드): 로그인 후 알림 권한을 받고 FCM 토큰을 여기에 적습니다
--     (app.js → startPush() → savePushToken()).
--   · Edge Function send-price-alert: service_role 로 토큰을 읽어
--     Firebase(FCM v1)로 정가 인상 알림을 보냅니다. 죽은 토큰은 그 자리에서 지웁니다.
--
-- 한 사람이 폰을 바꾸면 토큰이 새로 생기고, 같은 폰에서 다시 로그인하면 갱신됩니다.
-- unique (user_id, token) — 같은 사람·같은 폰은 한 줄만 남습니다.
-- ============================================================================

create table if not exists public.push_tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  token      text not null,
  platform   text not null default 'android'
             check (platform in ('android', 'ios', 'web')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, token)
);

create index if not exists push_tokens_user_idx  on public.push_tokens (user_id);
create index if not exists push_tokens_token_idx on public.push_tokens (token);

-- updated_at 자동 갱신 (schema.sql 의 공통 함수를 그대로 씁니다)
drop trigger if exists push_tokens_touch on public.push_tokens;
create trigger push_tokens_touch
  before update on public.push_tokens
  for each row execute function public.worthique_touch_updated_at();

revoke all on public.push_tokens from anon;
grant select, insert, update, delete on public.push_tokens to authenticated;
-- Edge Function(send-price-alert)은 service_role 로 전체 토큰을 읽고 죽은 토큰을 지웁니다.
grant select, insert, update, delete on public.push_tokens to service_role;

alter table public.push_tokens enable row level security;

drop policy if exists "push: read own"   on public.push_tokens;
drop policy if exists "push: insert own" on public.push_tokens;
drop policy if exists "push: update own" on public.push_tokens;
drop policy if exists "push: delete own" on public.push_tokens;

create policy "push: read own" on public.push_tokens
  for select to authenticated using (user_id = (select auth.uid()));

create policy "push: insert own" on public.push_tokens
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "push: update own" on public.push_tokens
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "push: delete own" on public.push_tokens
  for delete to authenticated using (user_id = (select auth.uid()));

-- 확인용 (선택)
-- select count(*) as tokens, count(distinct user_id) as users from public.push_tokens;
