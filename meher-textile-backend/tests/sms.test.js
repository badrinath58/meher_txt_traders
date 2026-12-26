const test = require("node:test"), assert = require("node:assert");
const S = require("../src/sms"), { check } = require("../src/configcheck");

test("Indian mobile numbers are converted to the international form", () => {
  assert.equal(S.toIndianMobile("9876543210"), "919876543210"); assert.equal(S.toIndianMobile("+91 98765 43210"), "919876543210");
  assert.throws(() => S.toIndianMobile("12345")); assert.throws(() => S.toIndianMobile(""));
});
test("MSG91 request body", () => {
  const b = S.buildPayload({ templateId: "TPL1", mobile: "9876543210", vars: { var1: "123456" } });
  assert.deepEqual(b, { template_id: "TPL1", short_url: "0", recipients: [{ mobiles: "919876543210", var1: "123456" }] });
});
test("production check: msg91 needs its settings", () => {
  const base = { NODE_ENV: "production", PAYMENTS_MODE: "phonepe", PHONEPE_ENV: "production", EMAIL_MODE: "smtp", SMS_MODE: "msg91", STAFF_JWT_SECRET: "a".repeat(40), CUSTOMER_JWT_SECRET: "b".repeat(40),
    FRONTEND_ORIGIN: "x", CRON_SECRET: "x", APP_BASE_URL: "x", STORAGE_MODE: "s3", SHIPPING_MODE: "shiprocket", DB_SSL: "true" };
  assert.equal(check(base).errors.length, 1);
  assert.equal(check({ ...base, MSG91_AUTH_KEY: "k", MSG91_TEMPLATE_ID_OTP: "t", MSG91_TEMPLATE_ID_NOTIFY: "n" }).errors.length, 0);
});
test("without credentials sending fails clearly instead of pretending", async () => {
  delete process.env.MSG91_AUTH_KEY; await assert.rejects(S.sendMsg91("9876543210", "hi", { otp: "1" }), /not configured/);
});
