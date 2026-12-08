# send-price-alert — 🔔 정가 인상 푸시 (FCM HTTP v1)

워티크 앱 사용자 폰의 상태바에 **정가 인상 알림**을 보내는 Edge Function입니다.
앱 안의 정가 인상 배너(`price-alerts.json`)와 같은 내용을 폰 알림으로도 전합니다.

```
supabase/functions/send-price-alert/
├── index.ts   요청 확인 · 알림 문구 · 토큰 조회 · 발송 · 죽은 토큰 정리
└── fcm.ts     서비스 계정 → Google OAuth2 액세스 토큰 → messages:send
```

## 준비물 (한 번만)

| 항목 | 값 |
| --- | --- |
| Firebase 프로젝트 | `findme-b42f7` (찾아줘와 같은 프로젝트 · 앱 `kr.worthique.app`) |
| 시크릿 `FIREBASE_SERVICE_ACCOUNT_JSON` | firebase-adminsdk 서비스 계정 JSON (한 줄 JSON 또는 base64) |
| 시크릿 `PUSH_ALERT_CRON_KEY` | 자동 점검(월요일 9시)이 부르는 열쇠 — 임의의 긴 문자열 |
| 표 `push_tokens` | `supabase/push_tokens.sql` (앱이 로그인 뒤 FCM 토큰을 적는 곳) |

```bash
supabase secrets set FIREBASE_SERVICE_ACCOUNT_JSON="$(cat firebase-adminsdk-….json)"
supabase secrets set PUSH_ALERT_CRON_KEY="<임의의 긴 문자열>"
supabase functions deploy send-price-alert
```

## 부르는 법

**전체 발송** (매주 월요일 정가 점검 · 스크립트)

```bash
curl -X POST "$SUPABASE_URL/functions/v1/send-price-alert" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY" \
  -H "x-push-key: $PUSH_ALERT_CRON_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'          # 본문을 비우면 price-alerts.json 을 직접 읽습니다
```

알림 내용을 직접 지정하려면:

```json
{ "alerts": [{ "brand": "샤넬", "item": "클래식 플랩백 미디엄",
               "old_price": 17900000, "new_price": 18800000, "rate": 5.0 }] }
```

- `new_price > old_price` 인 줄만 보냅니다(인하·보합은 무시).
- `{"dryRun": true}` 를 넣으면 보내지 않고 문구·받는 사람 수·FCM 인증 상태만 돌려줍니다.
- 앱에서 로그인한 사용자 JWT 로 부르면 **그 사람 폰으로만** 갑니다.

응답 예: `{"ok":true,"mode":"broadcast","sent":1,"failed":0,"removed":0,"recipients":1,"title":"[워티크] 샤넬 정가 인상","body":"클래식 플랩백 미디엄 17,900,000원 → 18,800,000원 (+5%)"}`

## 참고

- 알림 채널은 `worthique_price_alerts` — `AndroidManifest.xml` 의 `default_notification_channel_id` 와 같아야 합니다.
- FCM 이 `UNREGISTERED`/`NOT_FOUND` 라고 하면 그 토큰 줄은 그 자리에서 지웁니다(앱 삭제·재설치).
- 서비스 계정 키는 이 함수의 시크릿에만 있습니다. 저장소·앱에는 넣지 않습니다.
