// cart.js — bag + checkout in one page. Prices, stock, coupon, delivery and tax are all calculated by the SERVER;
// this page only shows them and sends the shopper's choices (address, coupon code, payment method).
let key = crypto.randomUUID();                        // one request key per visit: pressing "Place order" twice cannot create two orders
let lastOrder = null, hasMtm = false;
const show = id => ["empty", "checkout", "pay", "done"].forEach(x => $("#" + x).hidden = x !== id);

async function load() {
  if (CONFIG.apiBase === null) { say("The bag needs the backend connected. Set CONFIG.apiBase in js/config.js"); return; }
  let cart;
  try { cart = await api("/api/me/cart"); } catch (e) { if (/sign in/i.test(e.message)) return location.href = "account.html"; throw e; }
  if (!cart.items.length) return show("empty");
  hasMtm = cart.items.some(i => i.mtm); $("#mtmNote").hidden = !hasMtm;
  if (hasMtm) { const pol = await api("/api/policies"); $("#mtmText").textContent = pol.mtmPolicy; }   // the admin-written policy, shown BEFORE the customer pays
  table("#lines", ["Item", "Price", "Qty", "Total", ""], cart.items.map(i => [`${esc(i.name)}<br><small>${esc(i.color)}, ${esc(i.size)}${i.mtm ? " · made to measure" : ""}</small>` + i.problems.map(p => `<br><b class="low">${esc(p)}</b>`).join(""),
    money(i.price), `<button class="qtybtn" data-id="${i.id}" data-q="${i.qty - 1}">−</button> ${i.qty} <button class="qtybtn" data-id="${i.id}" data-q="${i.qty + 1}">+</button>`,
    money(i.price * i.qty), `<button class="qtybtn" data-del="${i.id}" aria-label="Remove">×</button>`]));
  const { addresses } = await api("/api/me/addresses");
  $("#addr").innerHTML = addresses.length ? opts(addresses, "id", a => `${a.label ? a.label + ": " : ""}${a.line1}, ${a.city} ${a.pincode}`) : '<option value="">No saved address. Add one first.</option>';
  await refreshQuote(); show("checkout");
}
async function refreshQuote() {
  try {
    const q = await api("/api/checkout/quote", "POST", { coupon_code: $("#coupon").value.trim() || undefined }), t = q.totals;
    const row = (l, v, cls) => `<div class="tot ${cls || ""}"><span>${l}</span><span>${v}</span></div>`;
    $("#totals").innerHTML = row("Subtotal", money(t.subtotal)) + (t.discount ? row("Discount" + (q.coupon ? " (" + esc(q.coupon) + ")" : ""), "−" + money(t.discount)) : "") +
      row("Delivery", t.delivery ? money(t.delivery) : "Free") + row("GST included", money(t.tax)) + row("Total", money(t.total), "big");
    $("#payOpts").innerHTML = (q.payment.cod ? '<label><input type="radio" name="pm" value="cod"> Cash on delivery</label>' : "") +
      (q.payment.online ? '<label><input type="radio" name="pm" value="online"> Pay online (simulated)</label>' : "") || "<p class='msg'>No payment method is available right now.</p>";
    const first = document.querySelector('input[name="pm"]'); if (first) first.checked = true;
    $("#place").disabled = q.problems.length > 0; if (q.problems.length) say(q.problems.join(". "));
  } catch (e) { say(e.message); }
}
$("#lines").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.del) await api("/api/me/cart/" + b.dataset.del, "DELETE"); else if (Number(b.dataset.q) < 1) await api("/api/me/cart/" + b.dataset.id, "DELETE"); else await api("/api/me/cart/" + b.dataset.id, "PATCH", { qty: Number(b.dataset.q) });
  say(""); load();
});
$("#applyCoupon").onclick = run(async () => { say(""); await refreshQuote(); });
$("#place").onclick = run(async () => {
  say(""); const pm = document.querySelector('input[name="pm"]:checked');
  if (!$("#addr").value) return say("Choose a delivery address (add one in your account)");
  if (!pm) return say("Choose a payment method");
  if (hasMtm && !$("#mtmOk").checked) return say("Please accept the made-to-measure policy");
  $("#place").disabled = true;
  try {
    const r = await api("/api/checkout/place", "POST", { address_id: Number($("#addr").value), payment_method: pm.value, coupon_code: $("#coupon").value.trim() || undefined, idempotency_key: key });
    lastOrder = r;
    if (r.next === "pay") {
      const p = await api("/api/checkout/pay/" + r.order_id, "POST");                 // the server creates the payment; the price comes from OUR order
      if (p.mode === "redirect") { say("Taking you to PhonePe..."); location.href = p.url; return; }   // use the address exactly as PhonePe gave it
      $("#payInfo").textContent = `Order ${r.order_no}: pay ${money(r.total)}. Your items are held for a short time.`; show("pay");   // simulated payment (development)
    }
    else { $("#doneInfo").textContent = `Order ${r.order_no} is confirmed. Total ${money(r.total)} (pay on delivery).`; show("done"); }
  } catch (err) { $("#place").disabled = false; throw err; }
});
const pay = ok => run(async () => {
  const r = await api("/api/checkout/pay-mock/" + lastOrder.order_id, "POST", { outcome: ok ? "success" : "failure" });
  if (r.paid) { $("#doneInfo").textContent = `Payment received for order ${lastOrder.order_no}. Thank you!`; show("done"); }
  else { key = crypto.randomUUID(); say("Payment failed. Your order was cancelled and your bag is unchanged."); load(); }   // new key: a retry makes a NEW order
});
$("#paySuccess").onclick = pay(true); $("#payFail").onclick = pay(false);
load().catch(e => say(e.message));
