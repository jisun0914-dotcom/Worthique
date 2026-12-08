# Supabase 준비 (워티크 서버)

앱은 Supabase 하나만 쓰면 됩니다. 서버 코드를 따로 배포하지 않습니다.
아래 단계를 하면 로그인·데이터·사진 저장이 모두 동작합니다.

## 0. 지금 쓰는 프로젝트

| 항목 | 값 |
|---|---|
| 프로젝트 ref | `aitzwkshtgmvoyympoep` |
| URL | `https://aitzwkshtgmvoyympoep.supabase.co` |
| 앱 키 (publishable/anon) | `sb_publishable_COrhaW8xxSOg2hwgie_XSA_yf2t2AoF` |

프로젝트와 키는 이미 준비되어 `www/config.js` 에 들어가 있습니다.
**아직 남은 것 두 가지: ① `schema.sql` 실행, ② Google Provider 켜기.**

## 1. (새로 만들 경우) 프로젝트 만들기

1. https://supabase.com/dashboard → **New project**
2. 이름: `worthique`
3. **Region: Northeast Asia (Seoul) `ap-northeast-2`** — 개인정보처리방침에 적은 저장 위치(대한민국 서울)와 맞춥니다.
4. 데이터베이스 비밀번호를 안전한 곳에 보관합니다(앱에는 쓰지 않지만 DB 복구에 필요).

## 2. 표·보안 정책 만들기 (지금 할 일)

1. 대시보드 → **SQL Editor** → **New query**
2. 이 폴더의 `schema.sql` 전체를 붙여 넣고 **Run**
3. (선택) `catalog_items.sql` 을 한 번 더 실행하면 인기 모델 정가 카탈로그가 서버 표로도 생깁니다.
   앱은 이 표 없이도 `www/catalog.js` 로 바로 동작합니다. 나중에 가격을 중앙에서 갱신할 때만 쓰세요.
4. 확인: **Table Editor** 에 `profiles`, `items`, `item_documents`, `wishlist`, `price_history`, `alerts`, `push_tokens` 가 보이고,
   **Storage** 에 `worthique-photos` 버킷이 **Private** 으로 생겼는지 봅니다.
   (`push_tokens` 는 `push_tokens.sql` 이 만듭니다 — 폰 알림 토큰 표입니다. 아래 7장 참고)

`schema.sql` 은 여러 번 실행해도 안전합니다. 정책을 고칠 때도 파일을 고쳐 다시 Run 하면 됩니다.
(모든 표는 `create table if not exists`, 모든 정책은 `drop policy if exists` 뒤 `create policy`,
버킷은 `on conflict (id) do update`, 함수는 `create or replace` 로 작성되어 있습니다.)

## 3. 구글 로그인 켜기 (지금 할 일)

1. Google Cloud Console → **API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트 ID 만들기 (웹 애플리케이션)**
2. **승인된 리디렉션 URI** 에 Supabase 콜백을 넣습니다:
   `https://aitzwkshtgmvoyympoep.supabase.co/auth/v1/callback`
3. Supabase 대시보드 → **Authentication → Providers → Google** → Enable
   - Client ID / Client Secret 에 위에서 받은 값을 넣고 저장
   - 현재 이 프로젝트는 **Google 이 꺼져 있습니다**(`/auth/v1/settings` 응답의 `"google": false`).
4. **Authentication → URL Configuration**
   - **Site URL**: `https://jisun0914-dotcom.github.io/Worthique/`
   - **Redirect URLs** 에 아래 세 줄을 그대로 추가
     - `https://jisun0914-dotcom.github.io/Worthique/**` (GitHub Pages 웹)
     - `http://localhost:5173/**` (로컬 테스트)
     - `kr.worthique.app://login-callback` (안드로이드 앱 — 딥링크로 로그인 결과를 받습니다)
5. **Authentication → Sign In / Providers → Email** 은 꺼 두어도 됩니다(구글 로그인만 사용).

> Google Cloud 에 넣는 것은 위의 Supabase 콜백 **하나뿐**입니다.
> Pages 주소와 앱 딥링크는 Supabase 의 Redirect URLs 에 넣는 값입니다.

> 구글 로그인만 쓰는 것은 개인정보처리방침 7항(“로그인 수단은 현재 구글 로그인만 제공”)과 맞습니다.
> 나중에 애플 로그인을 더하면 iOS 심사 대응이 쉬워집니다(기획서 5.2).

## 4. 앱 키

`www/config.js` 에 이미 들어 있습니다.

```js
window.WORTHIQUE_CONFIG = {
  SUPABASE_URL: "https://aitzwkshtgmvoyympoep.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_COrhaW8xxSOg2hwgie_XSA_yf2t2AoF",
  ...
};
```

- publishable(anon) 키만 씁니다. **`service_role` / secret 키는 절대 앱에 넣지 않습니다.**
- publishable 키는 공개되어도 되는 키입니다. 실제 보호는 2장에서 만든 RLS 정책이 합니다.
- 키를 바꾼 뒤에는 `npx cap sync android` 로 앱에 다시 복사합니다.

## 5. 확인할 것 (RLS 자체 점검)

SQL Editor에서 아래를 실행하면 정책이 켜져 있는지 한눈에 보입니다.

```sql
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('profiles','items','item_documents','wishlist','price_history','alerts')
order by tablename;
```

모두 `true` 여야 합니다. 그리고 로그인한 사용자 A의 토큰으로 B의 행을 조회하면 0건이어야 합니다.
(대시보드 Table Editor는 관리자 권한이라 모든 행이 보이는 것이 정상입니다.)

## 6. 계정 삭제

`delete_my_account()` 함수가 `schema.sql` 11번 항목에 들어 있습니다.
앱의 **설정 → 계정 → 계정 삭제** 에서 호출하며, 사진 → 계정 → 나머지 데이터 순서로 즉시 지웁니다.
개인정보처리방침 4항(탈퇴 시 즉시 삭제)과 일치합니다.

## 참고: 나중에 붙일 것

- **가격 자동 확인**: 지금은 `PRICE_LOOKUP_URL` 이 비어 있으면 앱이 “직접 입력”으로 안내합니다.
  기획서 4.2의 `서버 함수(가격 확인)` 를 Edge Function으로 만들고 그 주소를 `www/config.js` 에 넣으면 됩니다.
- **구독(Plus)**: RevenueCat/Play 결제는 2차 작업입니다.

## 7. 정가 인상 폰 알림 (FCM) — 2026-12-09 붙임

폰 상태바 알림은 아래 세 가지로 동작합니다. (자세한 사용법은 `functions/send-price-alert/README.md`)

| 조각 | 파일 | 하는 일 |
|---|---|---|
| 토큰 표 | `push_tokens.sql` | 앱이 로그인 뒤 FCM 토큰을 적는 표 + RLS(내 토큰만) |
| 앱 | `www/app.js` (`startPush`) | 알림 권한 → `PushNotifications.register()` → 토큰 upsert (웹은 no-op) |
| 서버 | `functions/send-price-alert` | 서비스 계정 → FCM HTTP v1 로 정가 인상 알림 발송 |

- Firebase 프로젝트는 찾아줘와 같은 `findme-b42f7` 이고, 앱 등록은 `kr.worthique.app` 입니다
  (`android/app/google-services.json`).
- 시크릿 두 개가 필요합니다: `FIREBASE_SERVICE_ACCOUNT_JSON`, `PUSH_ALERT_CRON_KEY`(자동 점검용).
- 알림 채널은 `worthique_price_alerts` — `AndroidManifest.xml` 의 `default_notification_channel_id` 와 같습니다.
