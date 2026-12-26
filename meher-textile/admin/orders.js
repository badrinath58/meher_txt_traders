// orders.js — staff order handling, coupons and settings. The server checks permissions and rules; this page shows its answers.
const A = "/api/admin", FLOW = ["placed", "payment_confirmed", "processing", "packing", "dispatched", "in_transit", "out_for_delivery", "delivered"];
const LOADERS = { orders: loadOrders, coupons: loadCoupons, sales: loadSales, settings: loadSettings };
function open(t) {
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  Object.keys(LOADERS).forEach(k => $("#t-" + k).hidden = k !== t); say(""); LOADERS[t]().catch(err => say(err.message));
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) open(b.dataset.t); };

async function loadOrders() {
  const { orders } = await api(`${A}/orders?q=${encodeURIComponent($("#q").value)}&status=${$("#st").value}`);
  table("#ordTable", ["Order", "Customer", "Date", "Status", "Payment", "Total", ""], orders.map(o => [esc(o.order_no), esc(o.customer), esc(day(o.created_at)), esc(o.status.replace(/_/g, " ")), esc(o.payment_status + " / " + o.payment_method), money(o.total),
    `<button data-act="view" data-id="${o.id}">Details</button> <button data-act="next" data-id="${o.id}" data-s="${o.status}">Next status</button> <button data-act="ship" data-id="${o.id}">Tracking</button> <button data-act="book" data-id="${o.id}">Book courier</button> <button data-act="sync" data-id="${o.id}">Sync courier</button> <button data-act="cancel" data-id="${o.id}">Cancel</button>`]));
}
$("#searchForm").onsubmit = run(loadOrders);
$("#ordTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return; const id = b.dataset.id;
  if (b.dataset.act === "view") {
    const d = await api(`${A}/orders/${id}`);
    $("#detail").innerHTML = `<h2>${esc(d.order.order_no)} · ${esc(d.order.customer)} (${esc(d.order.phone || "")})</h2><p>${d.history.map(h => esc(h.status.replace(/_/g, " ")) + " " + esc(day(h.created_at))).join(" → ")}</p>` +
      d.shipments.map(s => `<p>Courier: ${esc(s.courier)} · ${esc(s.tracking_no)}${s.is_manual ? " (entered manually)" : ""}</p>`).join("") +
      `<table class="tbl">${d.items.map(i => `<tr><td>${esc(i.product_name)}${i.is_made_to_measure ? " <b>(made to measure: production task created)</b>" : ""}</td><td>${i.qty}</td><td>${money(i.unit_price)}</td></tr>`).join("")}</table>` +
      `<a class="btn" target="_blank" href="${CONFIG.apiBase}${A}/orders/${id}/invoice">Open invoice</a>`; return;
  }
  if (b.dataset.act === "next") { const i = FLOW.indexOf(b.dataset.s), to = prompt("Move to which status?", FLOW[i + 1] || ""); if (!to) return; await api(`${A}/orders/${id}/status`, "POST", { status: to.trim() }); }
  if (b.dataset.act === "ship") { const courier = prompt("Courier name:"); if (!courier) return; const no = prompt("Tracking number:"); if (!no) return; await api(`${A}/orders/${id}/shipment`, "POST", { courier, tracking_no: no }); }
  if (b.dataset.act === "book") { const charge = prompt("Courier charge in ₹ (optional, recorded as an expense; leave empty to skip):"); const r = await api(`${A}/orders/${id}/create-shipment`, "POST", charge ? { charge: Number(charge) } : {}); say(`Booked with ${r.courier}: ${r.tracking_no}` + (r.simulated ? " (simulated, nothing was really booked)" : ""), true); loadOrders(); return; }
  if (b.dataset.act === "sync") { const r = await api(`${A}/orders/${id}/sync-shipment`, "POST", {}); say("Courier status: " + (r.label || r.status), true); loadOrders(); return; }
  if (b.dataset.act === "cancel") { if (!confirm("Cancel this order and return its stock?")) return; await api(`${A}/orders/${id}/cancel`, "POST", {}); }
  say("Done", true); loadOrders();
});

async function loadCoupons() {
  const { coupons } = await api(A + "/coupons");
  table("#coupTable", ["Code", "Offer", "Min order", "Used", "Ends", "Status", ""], coupons.map(c => [esc(c.code), c.kind === "voucher" ? "Gift voucher, balance " + money(c.balance) : c.discount_type === "percent" ? c.discount_value + "%" : money(c.discount_value), money(c.min_order), `${c.used_count}${c.max_uses ? " / " + c.max_uses : ""}`,
    esc(day(c.ends_at) || "no end"), c.is_active ? "On" : "Off", `<button data-id="${c.id}" data-on="${c.is_active ? 0 : 1}">${c.is_active ? "Turn off" : "Turn on"}</button> ${c.is_active ? `<button data-announce="${c.id}">Announce</button>` : ""}`]));
}
$("#coupForm").onsubmit = run(async () => {
  await api(A + "/coupons", "POST", { code: $("#cp-code").value, discount_type: $("#cp-type").value, discount_value: Number($("#cp-val").value), min_order: $("#cp-min").value || 0, max_uses: $("#cp-max").value || null,
    ends_at: $("#cp-end").value ? $("#cp-end").value.replace("T", " ") + ":00" : null });
  $("#coupForm").reset(); say("Coupon added", true); loadCoupons();
});
$("#coupTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.announce) { if (!confirm("Send this coupon to every customer who agreed to offers?")) return; const r = await api(`${A}/coupons/${b.dataset.announce}/announce`, "POST", {}); say(`Queued for ${r.queued_for} customers`, true); return; }
  await api(`${A}/coupons/${b.dataset.id}`, "PATCH", { is_active: b.dataset.on === "1" }); loadCoupons(); });

async function loadSales() {
  const [{ campaigns }, { categories }] = await Promise.all([api(A + "/campaigns"), api(A + "/categories")]);
  $("#sl-cat").innerHTML = '<option value="">Whole shop</option>' + opts(categories, "id", "name");
  table("#saleTable", ["Name", "Off", "Applies to", "From", "Until", "Status", ""], campaigns.map(c => [esc(c.name), c.discount_percent + "%", esc(c.category || "Whole shop"), esc(String(c.starts_at).replace("T", " ").slice(0, 16)), esc(String(c.ends_at).replace("T", " ").slice(0, 16)),
    c.is_active ? "On" : "Off", `<button data-id="${c.id}" data-on="${c.is_active ? 0 : 1}">${c.is_active ? "Turn off" : "Turn on"}</button> <button data-del="${c.id}">Delete</button>`]));
}
$("#saleForm").onsubmit = run(async () => {
  await api(A + "/campaigns", "POST", { name: $("#sl-name").value, discount_percent: Number($("#sl-pct").value), category_id: $("#sl-cat").value || null, starts_at: $("#sl-start").value, ends_at: $("#sl-end").value });
  $("#saleForm").reset(); say("Sale scheduled", true); loadSales();
});
$("#saleTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.del) { if (!confirm("Delete this sale?")) return; await api(`${A}/campaigns/${b.dataset.del}`, "DELETE"); } else await api(`${A}/campaigns/${b.dataset.id}`, "PATCH", { is_active: b.dataset.on === "1" });
  loadSales();
});
async function loadSettings() {
  const [{ settings }, g, att] = await Promise.all([api(A + "/settings"), api(A + "/integrations"), api(A + "/payments/attention")]);
  const on = (ready, mode, extra) => (ready ? "ON" : "OFF") + ` (${mode || "off"}${extra || ""})`;
  $("#intLine").innerHTML = `<b>Online payment:</b> ${on(g.payments.ready, g.payments.mode, g.payments.env ? ", " + g.payments.env : "")} · <b>Courier:</b> ${on(g.shipping.ready, g.shipping.mode, g.shipping.simulated ? ", simulated" : "")} · <b>OTP messages:</b> ${esc(g.notifications.mode)}`;
  const pr = g.problems || { errors: [], warnings: [] };         // production checks: dangerous leftovers from development
  $("#intLine").innerHTML += pr.errors.map(m => `<br><b class="low">PROBLEM: ${esc(m)}</b>`).join("") + pr.warnings.map(m => `<br>Warning: ${esc(m)}`).join("");
  table("#attTable", ["Order", "Amount", "Problem", "Date"], att.payments.map(p => [esc(p.order_no), money(p.amount), esc(String(p.flag || "").replace(/_/g, " ")), esc(day(p.created_at))]));
  table("#setTable", ["Setting", "Value", ""], settings.map(s => [esc(s.setting_key), esc(s.setting_value), `<button data-k="${esc(s.setting_key)}" data-v="${esc(s.setting_value)}">Edit</button>`]));
}
$("#setTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return; const v = prompt("New value for " + b.dataset.k, b.dataset.v); if (v === null) return; await api(A + "/settings", "PATCH", { key: b.dataset.k, value: v }); say("Saved", true); loadSettings(); });

if (CONFIG.apiBase === null) say("Backend not connected: set CONFIG.apiBase in js/config.js"); else open("orders");
$("#vouForm").onsubmit = run(async () => {
  const r = await api(A + "/vouchers", "POST", { value: Number($("#vo-val").value), expires_at: $("#vo-end").value ? $("#vo-end").value : null });
  $("#vouForm").reset(); say(`Voucher issued. Code: ${r.code}`, true); loadCoupons();
});
$("#vouProd").onclick = run(async () => {
  const text = prompt("Voucher amounts in rupees, separated by commas:", "500, 1000, 2000"); if (!text) return;
  await api(A + "/gift-voucher-product", "POST", { amounts: text.split(",").map(s => Number(s.trim())) });
  say("Created. Find it in the shop under Gift vouchers; edit it under Manage > Products.", true);
});
