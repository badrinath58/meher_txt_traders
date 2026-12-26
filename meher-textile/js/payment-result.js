// payment-result.js — where PhonePe sends the customer back. The address says nothing we trust (anyone can type it):
// we ask OUR server, which asks PhonePe, and only then show "paid". Pending payments are re-checked for about a minute.
const orderId = Number(new URLSearchParams(location.search).get("order"));
let tries = 0;
function finish(title, info, link) { $("#title").textContent = title; $("#info").textContent = info; $("#next").hidden = !link; if (link) $("#next").textContent = link; }
async function check() {
  try {
    const r = await api("/api/checkout/verify/" + orderId, "POST");
    if (r.paid) return finish("Payment received", `Thank you! Order ${r.order_no} is confirmed.`, "View my orders");
    if (r.cancelled) return finish("Payment was not completed", `Order ${r.order_no} was cancelled and your bag is unchanged. You can try again.`, "Back to my bag");
    if (++tries < 20) return setTimeout(check, 3000);                       // still pending: ask again in 3 seconds
    finish("Still waiting for the bank", "We will confirm your order automatically as soon as the payment is confirmed. You can check your orders later.", "View my orders");
  } catch (e) { if (/sign in/i.test(e.message)) location.href = "account.html"; else say(e.message); }
}
if (CONFIG.apiBase === null || !orderId) say("Nothing to check."); else check();
$("#next").addEventListener("click", e => { if ($("#next").textContent === "Back to my bag") { e.preventDefault(); location.href = "cart.html"; } });
