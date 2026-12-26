// notifyrules.js — WHO gets WHICH message on WHICH channel, and the message texts. Pure functions (no database), unit-tested.
// Three kinds of message: transactional (orders, payments, refunds: always allowed), alert (price drop / back in stock: needs opt-in)
// and marketing (coupons: needs opt-in). Channels are the customer's own choice, and phone/email must be verified.
const CATEGORY = { order_confirmed: "transactional", payment_confirmed: "transactional", order_update: "transactional", refund_update: "transactional", return_update: "transactional", referral_reward: "transactional", voucher_issued: "transactional",
  price_drop: "alert", back_in_stock: "alert", coupon: "marketing" };
const inr = n => "₹" + Number(n).toLocaleString("en-IN");
function allowed(event, c) {
  const cat = CATEGORY[event];
  if (!cat) return false;
  if (cat === "alert") return !!c.consent_price_alerts;
  if (cat === "marketing") return !!c.consent_marketing;
  return true;
}
function channelsFor(event, c) {
  if (!allowed(event, c)) return [];
  const out = [];
  if (c.pref_email && c.email_verified) out.push("email");
  if (c.pref_sms && c.phone_verified) out.push("sms");
  if (c.pref_whatsapp && c.phone_verified) out.push("whatsapp");          // WhatsApp only if the customer opted in
  if (c.pref_push && Number(c.push_count) > 0) out.push("push");           // browser notifications only if they allowed them in a browser
  return out;
}
const STATUS_TEXT = { dispatched: ["Shipment dispatched", "has been dispatched"], in_transit: ["Shipment in transit", "is on its way"], out_for_delivery: ["Out for delivery", "is out for delivery today"],
  delivered: ["Delivered", "has been delivered"], processing: ["Order being processed", "is being processed"], packing: ["Order being packed", "is being packed"], cancelled: ["Order cancelled", "has been cancelled"] };
function render(event, v = {}) {
  switch (event) {
    case "order_confirmed": return { title: "Order confirmed", body: `Your order ${v.orderNo} is confirmed. Total ${inr(v.total)}.` };
    case "payment_confirmed": return { title: "Payment received", body: `We received ${inr(v.amount)} for order ${v.orderNo}. Thank you!` };
    case "order_update": { const t = STATUS_TEXT[v.status] || ["Order update", `is now ${String(v.status).replace(/_/g, " ")}`];
      return { title: t[0], body: `Your order ${v.orderNo} ${t[1]}.` + (v.tracking ? ` Tracking: ${v.tracking}.` : "") }; }
    case "refund_update": return { title: `Refund ${v.status}`, body: `Your refund of ${inr(v.amount)} for order ${v.orderNo} is ${v.status}.` };
    case "return_update": return { title: "Return update", body: `Your ${v.kind} request for order ${v.orderNo} is now: ${String(v.status).replace(/_/g, " ")}.` };
    case "voucher_issued": return { title: "Your gift voucher", body: `Your gift voucher code${String(v.codes).includes(",") ? "s are" : " is"}: ${v.codes}. Type it in your bag at checkout. Keep it private: anyone with the code can use it.` };
    case "referral_reward": return { title: "Referral reward", body: `You earned a ${inr(v.amount)} coupon: ${v.code}. It is in My account > Coupons.` };
    case "price_drop": return { title: "Price drop", body: `${v.name} is now ${inr(v.price)} (was ${inr(v.oldPrice)}).` };
    case "back_in_stock": return { title: "Back in stock", body: `${v.name} is back in stock.` };
    case "coupon": return { title: "New coupon", body: `Use code ${v.code} for ${v.offer}.` };
    default: return { title: "Notification", body: "" };
  }
}
module.exports = { CATEGORY, allowed, channelsFor, render };
