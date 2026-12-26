const test = require("node:test"), assert = require("node:assert");
const { check } = require("../src/configcheck");
const good = { NODE_ENV: "production", PAYMENTS_MODE: "phonepe", PHONEPE_ENV: "production", EMAIL_MODE: "smtp", SMS_MODE: "msg91", MSG91_AUTH_KEY: "k", MSG91_TEMPLATE_ID_OTP: "t", MSG91_TEMPLATE_ID_NOTIFY: "n", STAFF_JWT_SECRET: "a".repeat(40), CUSTOMER_JWT_SECRET: "b".repeat(40),
  FRONTEND_ORIGIN: "https://x.com", CRON_SECRET: "z", APP_BASE_URL: "https://x.com", STORAGE_MODE: "s3", SHIPPING_MODE: "shiprocket", DB_SSL: "true", TOTP_ENC_KEY: "ab".repeat(32), COURIER_WEBHOOK_SECRET: "s" };
test("development settings are never flagged", () => assert.deepEqual(check({ NODE_ENV: "development", PAYMENTS_MODE: "mock" }), { errors: [], warnings: [] }));
test("a complete production setup has no errors or warnings", () => assert.deepEqual(check(good), { errors: [], warnings: [] }));
test("mock payments and mock OTP are errors in production", () => {
  const r = check({ ...good, PAYMENTS_MODE: "mock", EMAIL_MODE: "mock", SMS_MODE: undefined, NOTIFY_MODE: "mock" });
  assert.equal(r.errors.length, 3); assert.ok(r.errors.some(e => /PAYMENTS_MODE=mock/.test(e)) && r.errors.some(e => /EMAIL/.test(e)) && r.errors.some(e => /SMS/.test(e)));
});
test("weak or shared secrets are errors", () => {
  assert.equal(check({ ...good, STAFF_JWT_SECRET: "short" }).errors.length, 1); assert.equal(check({ ...good, CUSTOMER_JWT_SECRET: good.STAFF_JWT_SECRET }).errors.length, 1);
});
test("sandbox PhonePe is a warning", () => assert.equal(check({ ...good, PHONEPE_ENV: "sandbox" }).warnings.length, 1));
