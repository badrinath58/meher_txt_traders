const test = require("node:test"), assert = require("node:assert"), crypto = require("node:crypto");
const P = require("../src/payments/phonepe");
const S = require("../src/shipping/common");

test("rupees become paise", () => { assert.equal(P.toPaise(499), 49900); assert.equal(P.toPaise(10.5), 1050); });
test("PhonePe states map to ours", () => { assert.equal(P.mapState("COMPLETED"), "success"); assert.equal(P.mapState("FAILED"), "failed"); assert.equal(P.mapState("PENDING"), "pending"); assert.equal(P.mapState(undefined), "pending"); });
test("amount must match exactly before an order is confirmed", () => { assert.ok(P.amountMatches({ amount: 49900 }, 499)); assert.ok(!P.amountMatches({ amount: 100 }, 499)); assert.ok(!P.amountMatches(null, 499)); });
test("webhook header is SHA256(username:password)", () => {
  const good = crypto.createHash("sha256").update("user:pass").digest("hex");
  assert.ok(P.webhookAuthOk(good, "user", "pass")); assert.ok(P.webhookAuthOk(good.toUpperCase(), "user", "pass"));
  assert.ok(!P.webhookAuthOk("abc", "user", "pass")); assert.ok(!P.webhookAuthOk(good, "user", "wrong")); assert.ok(!P.webhookAuthOk(undefined, "user", "pass"));
});
test("create-payment body follows PhonePe's rules", () => {
  const b = P.buildPayBody({ merchantOrderId: "MT12-1700000000", amountPaise: 49900, redirectUrl: "https://shop.example/payment-result.html?order=12", expireAfter: 10 });
  assert.equal(b.amount, 49900); assert.equal(b.expireAfter, 300); assert.equal(b.paymentFlow.type, "PG_CHECKOUT"); assert.equal(b.paymentFlow.merchantUrls.redirectUrl.startsWith("https://"), true);
  assert.throws(() => P.buildPayBody({ merchantOrderId: "bad id!", amountPaise: 500, redirectUrl: "x" })); assert.throws(() => P.buildPayBody({ merchantOrderId: "OK-1", amountPaise: 50, redirectUrl: "x" }));
});
test("courier statuses are normalised", () => {
  assert.equal(S.normalizeStatus("Out For Delivery"), "out_for_delivery"); assert.equal(S.normalizeStatus("Delivered"), "delivered"); assert.equal(S.normalizeStatus("Undelivered - attempt failed"), "ndr");
  assert.equal(S.normalizeStatus("RTO Initiated"), "rto"); assert.equal(S.normalizeStatus("In Transit"), "in_transit"); assert.equal(S.normalizeStatus("AWB Assigned"), "booked"); assert.equal(S.normalizeStatus("???"), "unknown");
});
test("PIN code format", () => { assert.ok(S.isPin("560001")); assert.ok(!S.isPin("060001")); assert.ok(!S.isPin("5600")); });
