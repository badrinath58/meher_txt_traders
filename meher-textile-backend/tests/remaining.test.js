const test = require("node:test"), assert = require("node:assert");
const C = require("../src/checkout"), W = require("../src/whatsapp"), R = require("../src/referral"), N = require("../src/notifyrules");

const voucher = { is_active: 1, kind: "voucher", balance: 300, discount_type: "flat", discount_value: 500, min_order: 0, used_count: 0 };
test("gift voucher takes off up to its balance, never more than the subtotal", () => {
  const ctx = { customerId: 1, vouchersEnabled: true };
  assert.equal(C.applyCoupon(voucher, 1000, new Date(), ctx), 300); assert.equal(C.applyCoupon(voucher, 200, new Date(), ctx), 200);
  assert.throws(() => C.applyCoupon({ ...voucher, balance: 0 }, 1000, new Date(), ctx), /no balance/);
  assert.throws(() => C.applyCoupon(voucher, 1000, new Date(), { customerId: 1, vouchersEnabled: false }), /not available/);
  assert.throws(() => C.applyCoupon({ ...voucher, ends_at: "2020-01-01" }, 1000, new Date(), ctx), /expired/);
});
test("a coupon with an owner works only for that customer", () => {
  const c = { is_active: 1, discount_type: "flat", discount_value: 100, min_order: 0, max_uses: 1, used_count: 0, customer_id: 7 };
  assert.equal(C.applyCoupon(c, 500, new Date(), { customerId: 7 }), 100); assert.throws(() => C.applyCoupon(c, 500, new Date(), { customerId: 8 }), /not valid/);
});
test("WhatsApp request follows Meta's template format", () => {
  const p = W.buildPayload("9876543210", "Order MT1 is\nconfirmed.   Thanks", "order_update", "en");
  assert.equal(p.messaging_product, "whatsapp"); assert.equal(p.to, "919876543210"); assert.equal(p.type, "template");
  assert.deepEqual(p.template.components[0].parameters[0], { type: "text", text: "Order MT1 is confirmed. Thanks" });          // no line breaks or long space runs
  assert.throws(() => W.toWaNumber("123"));
});
test("referral codes are easy to read and checked", () => {
  const c = R.makeCode(); assert.ok(R.validCode(c)); assert.equal(c.length, 8); assert.ok(!R.validCode("R0O1I2X3")); assert.ok(!R.validCode(""));
  assert.notEqual(R.makeCode(), R.makeCode());
});
test("browser push is used only if the customer allowed it", () => {
  const c = { email_verified: 1, phone_verified: 1, pref_email: 0, pref_sms: 0, pref_whatsapp: 0, pref_push: 1, push_count: 0 };
  assert.deepEqual(N.channelsFor("order_update", c), []); assert.deepEqual(N.channelsFor("order_update", { ...c, push_count: 1 }), ["push"]);
  assert.deepEqual(N.channelsFor("order_update", { ...c, push_count: 1, pref_push: 0 }), []);
  assert.match(N.render("referral_reward", { code: "REFAB12", amount: 100 }).body, /REFAB12/);
});
