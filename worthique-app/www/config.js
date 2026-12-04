/**
 * Worthique (워티크) — 앱 설정
 * ---------------------------------------------------------------
 * Supabase 값을 받으면 이 파일 두 줄만 채우면 됩니다.
 *   SUPABASE_URL      : https://<프로젝트ref>.supabase.co
 *   SUPABASE_ANON_KEY : Project Settings > API > anon public 키
 *
 * service_role(비밀) 키는 절대 여기에 넣지 마세요.
 * 앱은 anon 키만 씁니다. 데이터 보호는 supabase/schema.sql 의 RLS 가 합니다.
 */
window.WORTHIQUE_CONFIG = {
  SUPABASE_URL: "https://aitzwkshtgmvoyympoep.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_COrhaW8xxSOg2hwgie_XSA_yf2t2AoF",

  // Storage 버킷 (schema.sql 이 만드는 이름과 같아야 합니다)
  STORAGE_BUCKET: "worthique-photos",

  // 선택: 공식 가격 조회 서버 함수(Edge Function) 주소.
  // 비워 두면 앱은 "직접 입력"으로 안내하고, 임의의 가격을 만들지 않습니다.
  PRICE_LOOKUP_URL: "",

  // 앱 정보
  APP_VERSION: "0.1.0",
  APP_ID: "app.worthique.mobile",
  // 안드로이드 구글 로그인 결과를 돌려받는 딥링크
  // Supabase > Authentication > URL Configuration 의 Redirect URLs 에도 같은 값을 넣습니다.
  NATIVE_REDIRECT_URL: "app.worthique.mobile://login-callback",

  // 약관·처리방침 (앱 안에 포함된 파일)
  PRIVACY_URL: "legal/privacy-policy.html",
  TERMS_URL: "legal/terms-of-service.html"
};
