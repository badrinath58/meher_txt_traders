// config.js — one switch per external service (easy to explain in a viva).
// "mock" = simulated for development. Change to "live" ONLY after adding
// real credentials on the server (never put secret keys in frontend code).
const CONFIG = {
  apiBase: null,        // null = demo mode (no backend). "" = API on the same domain (Vercel rewrite). Or a full address, e.g. "https://api.example.com"
  services: {
    phonepe:   "mock",   // payment gateway
    smsOtp:    "mock",   // mobile OTP
    shiprocket:"mock",   // courier tracking
    email:     "mock"
  },
  demoOtp: "123456",     // only used while smsOtp is "mock"
  checkoutEnabled: false // stays false until the backend exists (Phase 2+)
};
