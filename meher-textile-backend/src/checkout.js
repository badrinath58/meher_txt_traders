// checkout.js — pricing, coupon, delivery, tax and order-status rules as plain functions (no database), so they are easy to test.
const { http } = require("./stockmath");
const r2 = n => Math.round(n * 100) / 100;

// Coupon rules. Returns the discount amount, or throws a clear message.
// ctx = { customerId, vouchersEnabled }. A coupon with a customer_id belongs to that customer only. A gift voucher takes off up to its remaining balance.
function applyCoupon(c, subtotal, now = new Date(), ctx = {}) {
  if (!c || !c.is_active) throw http(400, "This coupon is not valid");
  if (c.customer_id && Number(c.customer_id) !== Number(ctx.customerId)) throw http(400, "This coupon is not valid");        // same message: do not reveal that it exists
  if (c.kind === "voucher") {
    if (!ctx.vouchersEnabled) throw http(400, "Gift vouchers are not available right now");
    if (c.ends_at && new Date(c.ends_at) < now) throw http(400, "This gift voucher has expired");
    if (!(Number(c.balance) > 0)) throw http(400, "This gift voucher has no balance left");
    return r2(Math.min(Number(c.balance), subtotal));
  }
  if (c.starts_at && new Date(c.starts_at) > now) throw http(400, "This coupon is not active yet");
  if (c.ends_at && new Date(c.ends_at) < now) throw http(400, "This coupon has expired");
  if (c.max_uses != null && c.used_count >= c.max_uses) throw http(400, "This coupon has been fully used");
  if (subtotal < Number(c.min_order)) throw http(400, `Add items worth ${r2(Number(c.min_order) - subtotal)} more to use this coupon`);
  const raw = c.discount_type === "percent" ? subtotal * Number(c.discount_value) / 100 : Number(c.discount_value);
  return r2(Math.min(raw, subtotal));                      // a coupon can never make the total negative
}
// Delivery: free above a threshold (both numbers come from settings).
const deliveryFor = (afterDiscount, { charge, freeAbove }) => afterDiscount <= 0 ? 0 : (freeAbove > 0 && afterDiscount >= freeAbove ? 0 : charge);

// Totals. The discount is shared across lines in proportion, then GST is worked out per line from each product's own rate.
// inclusive = true: shelf prices already contain GST (usual in India). false: GST is added on top.
function calcTotals({ lines, discount, delivery, inclusive = true }) {
  if (!lines.length) throw http(400, "Your bag is empty");
  const subtotal = r2(lines.reduce((s, l) => s + l.price * l.qty, 0));
  const disc = Math.min(discount, subtotal);
  let left = disc;
  const out = lines.map((l, i) => {
    const amount = r2(l.price * l.qty);
    let d = i === lines.length - 1 ? left : Math.min(r2(disc * amount / subtotal), left);   // last line takes the rounding remainder
    left = r2(left - d);
    const net = r2(amount - d), rate = Number(l.gstRate || 0);
    return { ...l, lineTotal: amount, discount: d, tax: inclusive ? r2(net * rate / (100 + rate)) : r2(net * rate / 100) };
  });
  const tax = r2(out.reduce((s, l) => s + l.tax, 0));
  return { subtotal, discount: disc, delivery, tax, total: r2(subtotal - disc + (inclusive ? 0 : tax) + delivery), lines: out };
}
// Same state: CGST + SGST halves. Different state: IGST. If the shop's state is not set yet, show one combined GST amount.
function splitTax(tax, sellerState, buyerState) {
  const n = s => String(s || "").trim().toLowerCase();
  if (!n(sellerState) || !n(buyerState)) return { cgst: 0, sgst: 0, igst: r2(tax), label: "GST" };
  if (n(sellerState) === n(buyerState)) { const half = r2(tax / 2); return { cgst: half, sgst: r2(tax - half), igst: 0, label: "CGST + SGST" }; }
  return { cgst: 0, sgst: 0, igst: r2(tax), label: "IGST" };
}
// Order status flow. Staff move an order forward only; cancelling is a separate action.
const ORDER_FLOW = ["placed", "payment_confirmed", "processing", "packing", "dispatched", "in_transit", "out_for_delivery", "delivered"];
const canAdvance = (from, to) => ORDER_FLOW.includes(from) && ORDER_FLOW.includes(to) && ORDER_FLOW.indexOf(to) > ORDER_FLOW.indexOf(from);
const CUSTOMER_CANCEL = ["placed", "payment_confirmed", "processing"];   // customers can cancel until packing starts
const invoiceNo = o => `INV-${new Date(o.created_at).getFullYear()}-${String(o.id).padStart(6, "0")}`;
module.exports = { applyCoupon, deliveryFor, calcTotals, splitTax, ORDER_FLOW, canAdvance, CUSTOMER_CANCEL, invoiceNo };
