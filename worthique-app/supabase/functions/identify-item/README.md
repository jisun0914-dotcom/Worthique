# 사진 · 영수증 AI 자동 인식 (`identify-item`)

앱의 **[제품등록]** 탭 맨 위 "사진 · 영수증으로 자동 인식" 버튼이 이 Edge Function 을 부릅니다.
사진을 1024px JPEG 로 줄여 보내면, Gemini(`gemini-3.5-flash-lite`)가 **명품 제품 사진** 또는
**매장 영수증 · 보증서**를 읽어 후보 1~3개(브랜드 · 제품명 · 스펙 · 정가 · 구매일 · 구매가)를
돌려줍니다. 앱은 고른 후보로 등록 폼을 채웁니다.

> 아직 배포하지 않아도 앱은 깨지지 않습니다. 404/500 이면
> "AI 인식 서버가 아직 연결되지 않았습니다. 직접 입력해 주세요." 안내만 보여 줍니다.

## 배포 (한 번만)

```bash
# 1) Supabase CLI 로그인 (처음 한 번)
supabase login

# 2) 이 저장소의 worthique-app 폴더에서 프로젝트 연결
cd worthique-app
supabase link --project-ref aitzwkshtgmvoyympoep

# 3) Gemini 키를 시크릿으로 저장 (Google AI Studio > API keys)
supabase secrets set GEMINI_API_KEY=여기에_키

# 4) 함수 배포 (JWT 검증은 기본값 그대로 켜 둡니다)
supabase functions deploy identify-item
```

배포 후 앱에서 사진을 한 장 넣어 확인합니다.

## 요청 / 응답

요청 (앱이 자동으로 보냄)

```json
{
  "imageBase64": "…(base64, data URL 접두어 없이)…",
  "mimeType": "image/jpeg",
  "catalogSummary": [{ "brand": "까르띠에", "name": "러브 브레이슬릿", "spec": "클래식 모델 · 옐로우 골드 18K", "official_price": 12700000 }]
}
```

응답

```json
{
  "ok": true,
  "kind": "receipt",
  "candidates": [
    {
      "brand": "까르띠에",
      "name": "러브 브레이슬릿",
      "spec": "클래식 모델 · 옐로우 골드 18K",
      "kind": "receipt",
      "official_price": 12700000,
      "purchase_price": 12980000,
      "purchase_date": "2026-11-28",
      "place": "갤러리아 압구정",
      "confidence": 0.86,
      "reason": "영수증 품명 'LOVE BRACELET'과 결제 금액이 카탈로그와 일치"
    }
  ]
}
```

## 원칙

- 사진에서 읽을 수 없는 값은 **만들지 않습니다.** 모르면 `null`.
- 카탈로그 정가는 제품이 확실히 일치할 때만 사용합니다. 앱은 AI가 읽은 정가를
  `직접 입력` 출처로 저장하고, 등록 전에 공식 홈페이지 확인을 안내합니다.
- 로그인(JWT) 없이는 호출할 수 없습니다. 사용자당 호출량은 Gemini 무료/유료 한도에 따릅니다.
