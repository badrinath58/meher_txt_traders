const test = require("node:test"), assert = require("node:assert");
const C = require("../src/checkout");
const line = (price, qty, gstRate) => ({ price, qty, gstRate });

test("totals: inclusive GST is carved out of the price, not added", () => {
  const t = C.calcTotals({ lines: [line(1050, 1, 5)], discount: 0, delivery: 0 });
  assert.equal(t.total, 1050); assert.equal(t.tax, 50);
});
test("totals: GST added on top when prices are exclusive", () => {
  const t = C.calcTotals({ lines: [line(1000, 1, 5)], discount: 0, delivery: 0, inclusive: false });
  assert.equal(t.tax, 50); assert.equal(t.total, 1050);
});
test("discount is shared across lines and sums exactly", () => {
  const t = C.calcTotals({ lines: [line(100, 1, 0), line(200, 1, 0), line(300, 1, 0)], discount: 100, delivery: 0 });
  assert.equal(t.lines.reduce((s, l) => s + l.discount, 0), 100); assert.equal(t.total, 500);
});
test("coupon rules", () => {
  const ok = { is_active: 1, discount_type: "percent", discount_value: 10, min_order: 500, max_uses: 2, used_count: 0 };
  assert.equal(C.applyCoupon(ok, 1000), 100);
  assert.throws(() => C.applyCoupon(ok, 300), /more to use/);
  assert.throws(() => C.applyCoupon({ ...ok, used_count: 2 }, 1000), /fully used/);
  assert.throws(() => C.applyCoupon({ ...ok, ends_at: "2020-01-01" }, 1000), /expired/);
  assert.equal(C.applyCoupon({ ...ok, discount_type: "flat", discount_value: 5000 }, 1000), 1000);   // never more than the subtotal
});
test("delivery is free above the threshold", () => {
  const s = { charge: 79, freeAbove: 1999 }; assert.equal(C.deliveryFor(1000, s), 79); assert.equal(C.deliveryFor(1999, s), 0);
});
test("GST split by state", () => {
  assert.deepEqual(C.splitTax(100, "Karnataka", "karnataka"), { cgst: 50, sgst: 50, igst: 0, label: "CGST + SGST" });
  assert.equal(C.splitTax(100, "Karnataka", "Kerala").igst, 100); assert.equal(C.splitTax(100, "", "Kerala").label, "GST");
});
test("order status only moves forward", () => {
  assert.ok(C.canAdvance("placed", "processing")); assert.ok(!C.canAdvance("packing", "processing")); assert.ok(!C.canAdvance("delivered", "placed")); assert.ok(!C.canAdvance("placed", "cancelled"));
});
