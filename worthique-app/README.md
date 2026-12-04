# Worthique (워티크) — 모바일 앱

사랑하는 것의 가치를 기록하는 보석함. **다중 사용자용 모바일 웹 + Capacitor Android** 프로젝트입니다.

- 기존 1인용 미니앱 `my-precious/` 는 **그대로 두었습니다.** 이 폴더와 완전히 분리되어 있고, 그 앱은 계속 동작합니다.
- 디자인은 `my-precious/index.html` 에서 확정된 색·글꼴·5개 탭 구조·35개 브랜드 자동완성·영수증/보증서 보관을 그대로 옮겼습니다.
- 서버는 **Supabase**(서울 리전) 하나만 씁니다. 로그인·데이터·사진 저장·계정 삭제가 모두 그 안에서 끝납니다.

```
worthique-app/
├── www/                     웹 앱 (이 폴더가 앱의 화면 전부)
│   ├── index.html           로그인·5개 탭·모달
│   ├── styles.css           디자인 토큰 (my-precious 와 동일)
│   ├── config.js            ★ Supabase URL·anon 키를 넣는 곳
│   ├── app.js               화면 로직 · Supabase 연동
│   ├── brands.js            35개 브랜드 + 빠른 칩 9개
│   ├── catalog.js           인기 모델 66개 · 2026 공식 정가 카탈로그(제품명 자동완성)
│   ├── vendor/supabase.js   supabase-js v2 (CDN 없이 앱에 내장)
│   ├── legal/               개인정보처리방침 · 이용약관 (앱 내 링크)
│   └── logo.png
├── supabase/
│   ├── schema.sql           표·RLS·Storage·계정 삭제 RPC
│   └── README.md            서버 준비 6단계
├── android/                 Capacitor 9 Android 프로젝트 (appId app.worthique.mobile)
│   └── app/src/main/assets/public/   www 의 사본 (cap sync 가 갱신)
├── resources/               앱 아이콘·스플래시 원본과 생성 스크립트
├── package.json
├── capacitor.config.json
└── README.md                (이 문서)
```

## 1. 지금 바로 되는 것

| 기능 | 상태 |
|---|---|
| Google 로그인 (웹·안드로이드) | 코드 완료 — Supabase 키와 구글 OAuth 설정만 필요 |
| 자산현황 (총 정가·상승률·TOP 3·브랜드 합계·정가 추이) | 완료 |
| 나의 보석함 (브랜드 필터·정렬·상세·수정·삭제) | 완료 |
| 제품등록 (브랜드 자동완성 35개·빠른 칩·사진) | 완료 |
| 위시리스트 (개별 인상 알림 토글·구매 완료 이동) | 완료 |
| 영수증·보증서 여러 장 (비공개 Storage, 1시간 임시 링크) | 완료 |
| JSON 백업 내려받기 | 완료 |
| 설정 > 계정 > **계정 삭제** (앱 안에서 즉시) | 완료 — `delete_my_account()` RPC |
| 다중 사용자 격리 (RLS) | 완료 — 모든 표·사진이 본인 행/폴더만 |
| 인기 모델 정가 카탈로그 | 완료 — `www/catalog.js` 66개 모델, 제품명 자동완성으로 정가·확인일 자동 입력 |
| 공식 정가 자동 조회 | **미연결** — `PRICE_LOOKUP_URL` 을 비워 두면 “직접 입력” 안내 |
| 푸시 알림 | 앱 내 알림함까지. FCM 푸시는 다음 단계 |
| 백업 **불러오기** | 다음 단계 (내려받기만) |
| 구독(Plus)·공유 카드 | 다음 단계 |

## 2. 연결된 Supabase 프로젝트 (2026-12-04 기준)

| 항목 | 값 |
|---|---|
| 프로젝트 | `aitzwkshtgmvoyympoep` |
| URL | `https://aitzwkshtgmvoyympoep.supabase.co` |
| 앱에 넣은 키 | `sb_publishable_COrhaW8xxSOg2hwgie_XSA_yf2t2AoF` (publishable — 공개되어도 되는 키) |
| 설정 파일 | `www/config.js` (이미 채워져 있음) |

**아직 서버 쪽에서 해야 할 일 두 가지**

1. SQL Editor 에서 `supabase/schema.sql` 실행 → 표·RLS·Storage·계정 삭제 함수 생성
   (지금 이 프로젝트에는 아직 표가 없습니다: `public.items` 조회 시 `PGRST205`)
2. Authentication → Providers → **Google** 켜기 (현재 `google: false` 상태)

### Google OAuth 리디렉션 URL (그대로 복사)

Supabase > Authentication > URL Configuration > **Redirect URLs** 에 아래 세 줄을 추가합니다.

```
https://jisun0914-dotcom.github.io/Worthique/**
http://localhost:5173/**
app.worthique.mobile://login-callback
```

- **Site URL** 은 `https://jisun0914-dotcom.github.io/Worthique/` 로 두면 됩니다(이미 GitHub Pages 가 켜져 있음).
- Google Cloud Console 의 **승인된 리디렉션 URI** 에는 Supabase 콜백 하나만 넣습니다:
  `https://aitzwkshtgmvoyympoep.supabase.co/auth/v1/callback`
- 안드로이드 앱은 `app.worthique.mobile://login-callback` 로 돌아옵니다
  (`auth-callback` 주소도 매니페스트에서 함께 받도록 해 두었습니다).

## 3. 웹에서 먼저 확인하기

Node.js 20+ 가 필요합니다.

```bash
cd worthique-app
npm install
npm run serve        # http://localhost:5173
```

`www/config.js` 가 비어 있으면 앱이 **설정 안내 화면**을 보여 줍니다(오류 화면 아님).
`supabase/README.md` 대로 서버를 만들고 URL·anon 키를 넣으면 로그인 화면이 나옵니다.

## 4. Supabase (서버 준비)

자세한 순서는 `supabase/README.md` 에 있습니다. 요약:

1. 프로젝트 생성 — **Seoul(ap-northeast-2)**
2. SQL Editor 에서 `supabase/schema.sql` 실행
3. Authentication → Providers → **Google** 켜기 (Google Cloud OAuth 클라이언트)
4. Authentication → URL Configuration 의 Redirect URLs 에 추가
   - `http://localhost:5173/**`
   - `https://<실제 도메인>/**`
   - `app.worthique.mobile://login-callback` ← 안드로이드 앱 로그인 복귀
5. Project Settings → API 의 URL·키 확인 (이미 `www/config.js` 에 들어 있음)
6. 안드로이드: `npx cap sync android`

> `service_role` 키는 절대 `www/` 안에 넣지 않습니다. 앱은 publishable(anon) 키만 씁니다.
> publishable 키는 공개되어도 되는 키이고, 실제 보호는 `schema.sql` 의 RLS 가 합니다.

## 5. 안드로이드 빌드

준비물: **JDK 21**, Android SDK (Android Studio 권장). Capacitor 9 기준 compileSdk/targetSdk 37, minSdk 26 입니다.
Android Studio의 **SDK Manager → Android 37 (API 37) Platform** 과 Build-Tools 가 설치되어 있어야 합니다
(없으면 `Failed to find target with hash string 'android-37'` 오류가 납니다).

```bash
cd worthique-app
npm install
npx cap sync android          # www → android/app/src/main/assets/public 복사 + 플러그인 연결
cd android
./gradlew assembleDebug       # 디버그 APK
./gradlew bundleRelease       # Play 업로드용 .aab
```

산출물:
- `android/app/build/outputs/apk/debug/app-debug.apk`
- `android/app/build/outputs/bundle/release/app-release.aab`

### 릴리스 서명

1. 키 만들기 (한 번만, 잃어버리면 업데이트 불가):

```bash
keytool -genkey -v -keystore worthique-release.jks -alias worthique \
  -keyalg RSA -keysize 2048 -validity 10000
```

2. `android/keystore.properties` 파일을 만들고 (이 파일은 `.gitignore` 에 있습니다):

```properties
storeFile=../worthique-release.jks
storePassword=********
keyAlias=worthique
keyPassword=********
```

3. `./gradlew bundleRelease` — 이제 서명된 `.aab` 가 나옵니다.

### 앱 아이콘·스플래시

`resources/icon.png`(1024), `resources/icon-foreground.png`, `resources/icon-background.png`, `resources/splash.png` 를 만들었고
안드로이드 `mipmap-*` / `drawable*` 에도 이미 넣어 두었습니다.
다시 만들려면:

```bash
python3 resources/generate-icons.py
```

또는 `npx @capacitor/assets generate --android` (resources 규격 사용).

## 6. 폴더 밖에서 필요한 것 (스토어 등록)

- Play Console 앱 아이콘 512×512: `worthique-store-docs/assets/app-icon-512.png`
- 스토어 문구·스크린샷: `worthique-store-docs/google-play-listing.md`
- 개인정보처리방침·이용약관 웹 게시본: `worthique-store-docs/*.html` (앱 안에도 `www/legal/` 로 들어 있음)

## 7. 설계 메모

- **데이터 모델**: `items`(브랜드·제품명·스펙·구매일·구매가·현재 정가·구매처·메모·사진 경로), `item_documents`, `wishlist`.
  화면에 필요한 `price_history`(정가 추이), `alerts`(알림함), `profiles`(닉네임·알림 마스터)를 더했습니다.
- **사진 경로 규칙**: `{auth.uid()}/items/{item_id}/cover.jpg`, `{auth.uid()}/items/{item_id}/docs/{uuid}.jpg`.
  Storage 정책이 첫 폴더를 사용자 id로 검사하므로 남의 사진은 목록조차 보이지 않습니다.
- **사진 개인정보**: 업로드 전 캔버스로 다시 그려(최대 1600px, JPEG 0.8) 촬영 위치(EXIF)를 지웁니다.
  PDF 는 원본 그대로 올립니다(5MB 제한).
- **정직한 가격**: 자동 조회가 없거나 실패하면 빈칸으로 두고 직접 입력을 안내합니다. 임의 가격을 만들지 않습니다.
- **계정 삭제**: 사진 → `auth.users` 행 순서로 지우고, 나머지 표는 `on delete cascade` 로 함께 사라집니다.
- **딥링크 로그인**: 웹은 같은 창 리디렉션, 앱은 `app.worthique.mobile://login-callback` 로 돌아옵니다
  (`AndroidManifest.xml` 의 intent-filter + `@capacitor/app`).
- **오프라인**: 마지막으로 받은 데이터를 화면에 유지합니다. 서버 쓰기는 실패 시 토스트로 알립니다.

## 8. 남은 체크리스트

- [x] `www/config.js` — `SUPABASE_URL`, `SUPABASE_ANON_KEY` (연결됨)
- [ ] Supabase SQL Editor — `supabase/schema.sql` 실행
- [ ] Google OAuth 클라이언트 → Supabase Provider 연결 (현재 꺼져 있음)
- [ ] Redirect URLs 등록 (위 2장의 세 줄)
- [ ] `npx cap sync android`
- [ ] 실기기에서 구글 로그인 → 제품 1점 등록 → 사진 → 영수증 → 위시리스트 → JSON 백업 → 계정 삭제 순서로 확인

문제가 생기면 `www/config.js` 의 값과 Supabase Redirect URLs 를 먼저 확인하세요.
로그인 후 빈 화면이면 브라우저 콘솔의 `row-level security` 오류를 확인합니다(정책 미실행 신호).
