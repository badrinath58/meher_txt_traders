// returns.js — return, replacement and refund rules as plain functions (no database), so they can be tested and explained.
const { http } = require("./stockmath");
const r2 = n => Math.round(n * 100) / 100;
const REASONS = ["defective", "wrong_item", "size_issue", "not_as_described", "changed_mind", "other"];
const KINDS = ["return", "replacement", "refund"];
// The workflow from the brief: submitted > under review > approved/rejected > pickup > received > inspection > completed.
const NEXT = { submitted: ["under_review", "rejected"], under_review: ["approved", "rejected"], approved: ["pickup_scheduled"], pickup_scheduled: ["received"],
  received: ["inspected"], inspected: ["completed", "rejected"], rejected: [], completed: [] };
const canMoveReturn = (from, to) => (NEXT[from] || []).includes(to);

// Can this customer ask for this? Window and made-to-measure rules come from settings the Super Admin controls.
function checkEligibility({ orderStatus, deliveredAt, item, qty, reason, kind, windowDays, mtmAllowed, now = new Date() }) {
  if (!KINDS.includes(kind)) throw http(400, "Choose return, replacement or refund");
  if (!REASONS.includes(reason)) throw http(400, "Choose a reason");
  if (orderStatus !== "delivered" || !deliveredAt) throw http(409, "Returns can be requested after the order is delivered");
  const days = (now - new Date(deliveredAt)) / 864e5;
  if (days > windowDays) throw http(409, `The ${windowDays}-day return window for this order has ended`);
  const left = item.qty - item.alreadyRequested;
  if (!Number.isInteger(qty) || qty < 1 || qty > left) throw http(400, left > 0 ? `You can request up to ${left} of this item` : "A request already covers all of this item");
  if (item.isMadeToMeasure && !mtmAllowed && reason !== "defective") throw http(409, "Made-to-measure items can only be returned if they are defective or not stitched to your measurements");
}
// Money for one item: its price, minus its share of any order discount. Delivery charges are not refunded automatically.
const refundAmount = ({ unitPrice, qty, orderSubtotal, orderDiscount }) => {
  const line = unitPrice * qty; return r2(line - (orderSubtotal > 0 ? orderDiscount * line / orderSubtotal : 0));
};
// A payment can never be refunded for more than was paid (counting refunds already made or pending).
function capRefund(paid, alreadyRefunded, wanted) {
  const left = r2(paid - alreadyRefunded);
  if (!(wanted > 0)) throw http(400, "Refund amount must be more than 0");
  if (wanted > left + 0.001) throw http(409, `Only ${left.toFixed(2)} is left to refund on this payment`);
  return r2(wanted);
}
const paymentStatusAfter = (paid, refunded) => refunded >= paid - 0.005 ? "refunded" : refunded > 0 ? "partial_refund" : "paid";
module.exports = { REASONS, KINDS, NEXT, canMoveReturn, checkEligibility, refundAmount, capRefund, paymentStatusAfter };
