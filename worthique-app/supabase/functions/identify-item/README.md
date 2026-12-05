# 사진 · 영수증 AI 자동 인식 + 실시간 정가 검색 (`identify-item`)

앱의 **[제품등록]** 탭 맨 위 "사진으로 자동 등록" 블록이 이 Edge Function 을 부릅니다.
사진을 1024px JPEG 로 줄여 보내면, Gemini(`gemini-3.5-flash-lite`)가 **명품 제품 사진** 또는
**매장 영수증 · 보증서**를 읽어 후보 1~3개(브랜드 · 제품명 · 스펙 · 정가 · 구매일 · 구매가)를
돌려줍니다. 앱은 고른 후보로 등록 폼을 채웁니다.

카탈로그(134종)에 없는 제품은 **두 번째 호출**에서 `tools: [{"google_search": {}}]` 그라운딩으로
한국 공식 정가를 찾아 `searched_price` 로 함께 돌려줍니다. 이 값은 추정가이므로
`price_source_note`("구글 검색 추정가 · 공식몰 확인 필요")를 항상 같이 보내고, 앱은 이 값으로
`현재 공식 정가` 칸을 채운 뒤 **`검색 추정가 (공식몰 확인 필요)`** 표시를 값 옆에 남깁니다.
카탈로그에 있는 제품은 검색하지 않고 확인된 카탈로그 정가를 그대로 씁니다.

### '부터' 최저가만 있는 제품

공식몰·백화점 온라인몰에 단품 정가가 없고 `₩6,290,000부터`처럼 **최저 구성 기준 가격만** 적혀 있으면
그 최저가를 `searched_price` 로 씁니다(예: 다미아니 벨에포크 M). 이때는 `price_basis: "from"`,
`price_source_note`/`note` = **"공식몰 최저가(~부터) 기준 추정가 · 옵션별 가격 확인 필요"**,
`price_place_note`/`place_note` 에 `...부터` 표기를 남겨, 앱의 가격 칸 아래 배지와 안내 줄에
**왜 추정가인지(옵션별 가격 차이)** 가 그대로 보이게 합니다. 기사 속 숫자나 비공개 품목(에르메스 버킨)은 여전히 쓰지 않습니다.

> 아직 배포하지 않아도 앱은 깨지지 않습니다. 404/500 이면
> "AI 인식 서버가 아직 연결되지 않았습니다. 직접 입력해 주세요." 안내만 보여 줍니다.

## 배포 (한 번만)

```bash
# 1) Supabase CLI 로그인 (처음 한 번)
supabase login

# 2) 이 저장소의 worthique-app 폴더에서 프로젝트 연결
cd worthique-app
supabase link --project-ref aitzwkshtgmvoyympoep

# 3) Gemini 키를 시크릿으로 저장 (Google AI Studio > API keys · 결제 연결 필요)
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

응답 (사진 인식)

```json
{
  "ok": true,
  "kind": "receipt",
  "candidates": [
    {
      "brand": "까르띠에",
      "name": "러브 브레이슬릿",
      "spec": "클래식 모델 · 옐로우 골드 18K",
      "category": "주얼리",
      "kind": "receipt",
      "official_price": 12700000,
      "price_source": "catalog",
      "searched_price": null,
      "price_source_note": "",
      "purchase_price": 12700000,
      "purchase_date": "2026-11-20",
      "place": "CARTIER BOUTIQUE MYEONGDONG",
      "confidence": 0.99,
      "reason": "영수증 품명 'LOVE BRACELET YELLOW GOLD 18K'와 결제 금액 12,700,000원이 카탈로그와 일치"
    }
  ],
  "price_search": { "attempted": 1, "note": "구글 검색 추정가 · 공식몰 확인 필요", "searched": 1 }
}
```

카탈로그에 없는 제품이면 `price_source: "none"`, `searched_price: 1790000` 처럼
검색 추정가가 함께 돌아옵니다. `price_source` 는 `catalog` | `photo` | `none` 입니다.

## 정가만 검색 (사진 없이 · '정가 확인' 버튼)

```json
{ "mode": "price", "brand": "발렌시아가", "name": "시티 미니백", "spec": "아뇨 클래식 · 블랙" }
```

```json
{ "ok": true, "found": true, "price": 2990000, "estimated": true, "basis": "fixed",
  "note": "구글 검색 추정가 · 공식몰 확인 필요",
  "place_note": "발렌시아가 공식 온라인 스토어, 여성 르 시티 백 미니 블랙",
  "checked": "2026-12-06" }
```

'부터' 최저가만 공개된 제품이면 `basis: "from"` 과 함께 이유가 돌아옵니다.

```json
{ "ok": true, "found": true, "price": 6290000, "estimated": true, "basis": "from",
  "note": "공식몰 최저가(~부터) 기준 추정가 · 옵션별 가격 확인 필요",
  "place_note": "다미아니 공식몰 벨에포크 M 6,290,000원부터 · 옵션별 가격 확인 필요",
  "checked": "2026-12-06" }
```

## 원칙

- 사진에서 읽을 수 없는 값은 **만들지 않습니다.** 모르면 `null`.
- 카탈로그 정가는 제품이 확실히 일치할 때만 사용합니다. 앱은 AI가 읽은 정가를
  `직접 입력` 출처로 저장하고, 등록 전에 공식 홈페이지 확인을 안내합니다.
- 검색으로 찾은 가격은 **추정가**입니다. 앱은 `검색 추정가` 출처로 저장하고
  `검색 추정가 (공식몰 확인 필요)` 표시를 값 옆에 남깁니다.
- 같은 모델은 6시간 동안 다시 검색하지 않습니다(함수 인스턴스 메모리 캐시).
- 로그인(JWT) 없이는 호출할 수 없습니다. 사용자당 호출량은 Gemini 무료/유료 한도에 따릅니다.
