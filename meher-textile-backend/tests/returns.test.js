const test = require("node:test"), assert = require("node:assert");
const R = require("../src/returns"), N = require("../src/notifyrules"), P = require("../src/payments/phonepe");
const ok = { orderStatus: "delivered", deliveredAt: new Date(Date.now() - 2 * 864e5), item: { qty: 2, alreadyRequested: 0, isMadeToMeasure: false }, qty: 1, reason: "size_issue", kind: "return", windowDays: 7, mtmAllowed: false };

test("a normal return inside the window is allowed", () => assert.doesNotThrow(() => R.checkEligibility(ok)));
test("outside the return window is refused", () => assert.throws(() => R.checkEligibility({ ...ok, deliveredAt: new Date(Date.now() - 10 * 864e5) }), /window/));
test("only delivered orders can be returned", () => assert.throws(() => R.checkEligibility({ ...ok, orderStatus: "dispatched" }), /delivered/));
test("cannot request more than was bought (counting earlier requests)", () => {
  assert.throws(() => R.checkEligibility({ ...ok, qty: 3 }), /up to 2/); assert.throws(() => R.checkEligibility({ ...ok, item: { ...ok.item, alreadyRequested: 2 } }), /already covers/);
});
test("made-to-measure: only defects unless the admin allows more", () => {
  const mtm = { ...ok, item: { ...ok.item, isMadeToMeasure: true } };
  assert.throws(() => R.checkEligibility(mtm), /defective/); assert.doesNotThrow(() => R.checkEligibility({ ...mtm, reason: "defective" })); assert.doesNotThrow(() => R.checkEligibility({ ...mtm, mtmAllowed: true }));
});
test("return workflow only goes forward", () => {
  assert.ok(R.canMoveReturn("submitted", "under_review")); assert.ok(R.canMoveReturn("inspected", "completed")); assert.ok(!R.canMoveReturn("submitted", "completed")); assert.ok(!R.canMoveReturn("completed", "approved"));
});
test("refund amount includes the item's share of the discount", () => {
  assert.equal(R.refundAmount({ unitPrice: 500, qty: 1, orderSubtotal: 1000, orderDiscount: 100 }), 450);
  assert.equal(R.refundAmount({ unitPrice: 500, qty: 2, orderSubtotal: 1000, orderDiscount: 0 }), 1000);
});
test("a payment cannot be refunded for more than was paid", () => {
  assert.equal(R.capRefund(1000, 300, 700), 700); assert.throws(() => R.capRefund(1000, 300, 701), /left to refund/); assert.throws(() => R.capRefund(1000, 0, 0));
});
test("order payment status after refunds", () => { assert.equal(R.paymentStatusAfter(1000, 0), "paid"); assert.equal(R.paymentStatusAfter(1000, 400), "partial_refund"); assert.equal(R.paymentStatusAfter(1000, 1000), "refunded"); });
test("PhonePe refund states", () => { assert.equal(P.mapRefundState("COMPLETED"), "processed"); assert.equal(P.mapRefundState("FAILED"), "failed"); assert.equal(P.mapRefundState("PENDING"), "pending"); assert.match(P.refundIdFor(12), /^RF12-\d+$/); });

const cust = { email_verified: 1, phone_verified: 1, pref_email: 1, pref_sms: 1, pref_whatsapp: 0, consent_marketing: 0, consent_price_alerts: 0 };
test("order messages go to verified channels the customer chose", () => {
  assert.deepEqual(N.channelsFor("order_confirmed", cust), ["email", "sms"]);
  assert.deepEqual(N.channelsFor("order_confirmed", { ...cust, phone_verified: 0 }), ["email"]);
  assert.deepEqual(N.channelsFor("order_confirmed", { ...cust, pref_whatsapp: 1 }), ["email", "sms", "whatsapp"]);
});
test("price-drop, back-in-stock and coupons are sent ONLY to customers who opted in", () => {
  assert.deepEqual(N.channelsFor("price_drop", cust), []); assert.deepEqual(N.channelsFor("coupon", cust), []);
  assert.deepEqual(N.channelsFor("price_drop", { ...cust, consent_price_alerts: 1 }), ["email", "sms"]); assert.deepEqual(N.channelsFor("coupon", { ...cust, consent_marketing: 1 }), ["email", "sms"]);
  assert.deepEqual(N.channelsFor("unknown_event", cust), []);
});
test("message texts", () => {
  assert.match(N.render("order_update", { orderNo: "MT1", status: "out_for_delivery" }).body, /out for delivery/);
  assert.match(N.render("price_drop", { name: "Polo", price: 999, oldPrice: 1399 }).body, /999/);
});
