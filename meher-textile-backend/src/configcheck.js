// configcheck.js — checks the production settings and lists dangerous leftovers from development. Pure function (no database), tested.
// errors = the shop is unsafe or cannot work properly. warnings = something is off or not switched on yet.
function check(env) {
  const errors = [], warnings = [];
  if (env.NODE_ENV !== "production") return { errors, warnings };
  if (env.PAYMENTS_MODE === "mock") errors.push("PAYMENTS_MODE=mock: simulated payments are blocked in production (online payment is treated as OFF). Use phonepe.");
  for (const ch of ["email", "sms"]) {
    const mode = env[ch.toUpperCase() + "_MODE"] || env.NOTIFY_MODE || "mock";
    if (mode === "mock") errors.push(`${ch.toUpperCase()} is in mock mode: every verification code is the fixed demo code, so anyone could verify any ${ch === "email" ? "email address" : "mobile number"}. Switch on a real provider before going live.`);
  }
  if ((env.SMS_MODE || env.NOTIFY_MODE) === "msg91" && (!env.MSG91_AUTH_KEY || !env.MSG91_TEMPLATE_ID_OTP)) errors.push("SMS_MODE=msg91 needs MSG91_AUTH_KEY and MSG91_TEMPLATE_ID_OTP.");
  if (env.SMS_MODE === "msg91" && !env.MSG91_TEMPLATE_ID_NOTIFY) warnings.push("No MSG91_TEMPLATE_ID_NOTIFY: only verification codes go by SMS; order updates by SMS will show as failed in the message log.");
  if (!/^[0-9a-f]{64}$/i.test(env.TOTP_ENC_KEY || "")) warnings.push("TOTP_ENC_KEY is not set (64 hex characters): staff two-factor sign-in cannot be turned on.");
  if (env.WHATSAPP_MODE === "cloud" && !(env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_TOKEN && env.WHATSAPP_TEMPLATE_NAME)) errors.push("WHATSAPP_MODE=cloud needs WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TOKEN and WHATSAPP_TEMPLATE_NAME.");
  if (env.PUSH_MODE === "webpush" && !(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT)) errors.push("PUSH_MODE=webpush needs VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT.");
  if (!env.COURIER_WEBHOOK_SECRET) warnings.push("COURIER_WEBHOOK_SECRET is not set: couriers cannot push status updates (staff can still press Sync).");
  if (env.DEMO_OTP) warnings.push("DEMO_OTP is set. Remove it from the production environment.");
  for (const k of ["STAFF_JWT_SECRET", "CUSTOMER_JWT_SECRET"]) if (!env[k] || env[k].length < 32) errors.push(`${k} is missing or shorter than 32 characters.`);
  if (env.STAFF_JWT_SECRET && env.STAFF_JWT_SECRET === env.CUSTOMER_JWT_SECRET) errors.push("STAFF_JWT_SECRET and CUSTOMER_JWT_SECRET must be different.");
  if (!env.FRONTEND_ORIGIN) warnings.push("FRONTEND_ORIGIN is not set (needed if the website and API are on different domains).");
  if (!env.CRON_SECRET) warnings.push("CRON_SECRET is not set: the daily clean-up job cannot run.");
  if (!env.APP_BASE_URL) warnings.push("APP_BASE_URL is not set (needed for PhonePe return links and the sitemap).");
  if (env.PAYMENTS_MODE === "phonepe" && env.PHONEPE_ENV !== "production") warnings.push("PhonePe is in SANDBOX mode: no real money will move.");
  if (env.STORAGE_MODE !== "s3") warnings.push("Image upload storage is not configured (staff can only paste image addresses; customers cannot upload return photos).");
  if (env.SHIPPING_MODE === "mock") warnings.push("SHIPPING_MODE=mock: couriers are simulated.");
  if (env.DB_SSL !== "true") warnings.push("DB_SSL is not true: most managed databases require an encrypted connection.");
  return { errors, warnings };
}
module.exports = { check };
