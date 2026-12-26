// me.js — the signed-in customer's own area. The server only ever returns THIS customer's data.
const M = "/api/me";
const FIELDS = { top: ["Chest", "Waist", "Shoulder", "Sleeve length", "Shirt length", "Neck"], bottom: ["Waist", "Hip", "Inseam", "Outseam", "Thigh", "Ankle"] };
const LOADERS = { profile: loadProfile, addresses: loadAddresses, measurements: loadMeasurements, orders: loadOrders, returns: loadReturns, wishlist: loadWishlist, coupons: loadCoupons, payments: loadPayments, notifications: loadNotes };
function open(t) {
  if (!LOADERS[t]) t = "profile"; location.hash = t;
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  Object.keys(LOADERS).forEach(k => $("#t-" + k).hidden = k !== t); say("");
  LOADERS[t]().catch(err => { if (/sign in/i.test(err.message)) location.href = "account.html"; else say(err.message); });
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) open(b.dataset.t); };
$("#logout").onclick = async () => { await api("/api/auth/logout/customer", "POST"); location.href = "index.html"; };

// ---------- profile ----------
async function loadProfile() {
  const p = await api(M + "/profile"); $("#p-name").value = p.name; $("#k-mkt").checked = !!p.consent_marketing; $("#k-alert").checked = !!p.consent_price_alerts;
  $("#verifyLine").textContent = `${p.email} (${p.email_verified ? "verified" : "NOT verified"}) · ${p.phone} (${p.phone_verified ? "verified" : "NOT verified"})`;
  $("#k-push").checked = !!p.pref_push; $("#k-email").checked = !!p.pref_email; $("#k-sms").checked = !!p.pref_sms; $("#k-wa").checked = !!p.pref_whatsapp;
  window.pendingContact = window.pendingContact || null;
}
$("#nameForm").onsubmit = run(async () => { await api(M + "/profile", "PATCH", { name: $("#p-name").value }); say("Saved", true); });
const urlB64 = s => { const r = atob((s + "=".repeat((4 - s.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
async function togglePush(on) {                                  // ask the browser for permission and register this browser with the shop (or remove it)
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser does not support notifications.");
  const reg = await navigator.serviceWorker.register("/sw.js");
  if (on) {
    const { key } = await api("/api/push/key"); if (!key) throw new Error("Browser notifications are not switched on for this shop yet.");
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Please allow notifications in your browser settings.");
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(key) });
    await api(M + "/push/subscribe", "POST", sub.toJSON());
  } else { const sub = await reg.pushManager.getSubscription(); if (sub) { await api(M + "/push", "DELETE", { endpoint: sub.endpoint }); await sub.unsubscribe(); } }
}
const saveChannelsNow = () => api(M + "/profile", "PATCH", { channels: { email: $("#k-email").checked, sms: $("#k-sms").checked, whatsapp: $("#k-wa").checked, push: $("#k-push").checked } });
["#k-email", "#k-sms", "#k-wa"].forEach(s => $(s).onchange = run(async () => { await saveChannelsNow(); say("Saved", true); }));
$("#k-push").onchange = async e => { try { await togglePush(e.target.checked); await saveChannelsNow(); say("Saved", true); } catch (err) { e.target.checked = !e.target.checked; say(err.message); } };
$("#k-mkt").onchange = run(async e => { await api(M + "/profile", "PATCH", { marketing: e.target.checked }); say("Saved", true); });
$("#k-alert").onchange = run(async e => { await api(M + "/profile", "PATCH", { priceAlerts: e.target.checked }); say("Saved", true); });
$("#contactForm").onsubmit = run(async () => {
  const kind = $("#c-kind").value, value = $("#c-val").value.trim().toLowerCase(); const r = await api(M + "/change-contact", "POST", { kind, value });
  window.pendingContact = value; say(r.message + (CONFIG.apiBase !== null ? " (Demo mode: the code is 123456.)" : ""), true); loadProfile();
});
$("#codeForm").onsubmit = run(async () => {
  if (!window.pendingContact) return say("Use 'Send code' first");
  await api("/api/auth/customer/verify", "POST", { target: window.pendingContact, code: $("#cv-code").value }); $("#codeForm").reset(); say("Verified", true); loadProfile();
});
$("#pwForm").onsubmit = run(async () => { await api(M + "/password", "POST", { current: $("#pw-cur").value, next: $("#pw-new").value }); $("#pwForm").reset(); say("Password changed", true); });

// ---------- addresses ----------
async function loadAddresses() {
  const { addresses } = await api(M + "/addresses");
  table("#addrTable", ["Label", "Address", "PIN", ""], addresses.map(a => [esc(a.label || "") + (a.is_default ? " (default)" : ""), esc(`${a.line1} ${a.line2 || ""}, ${a.city}, ${a.state}`), esc(a.pincode), `<button data-id="${a.id}">Delete</button>`]));
}
$("#addrForm").onsubmit = run(async () => {
  await api(M + "/addresses", "POST", { label: $("#a-label").value, line1: $("#a-l1").value, line2: $("#a-l2").value, city: $("#a-city").value, state: $("#a-state").value, pincode: $("#a-pin").value });
  $("#addrForm").reset(); say("Address saved", true); loadAddresses();
});
$("#addrTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return; await api(M + "/addresses/" + b.dataset.id, "DELETE"); loadAddresses(); });

// ---------- measurements: the fields change with the garment type ----------
function drawFields() { $("#meaFields").innerHTML = FIELDS[$("#m-type").value].map(f => `<label>${f} (in)<input name="${f}" type="number" step="0.5" min="1" required></label>`).join("") + '<button class="btn">Save profile</button>'; }
$("#m-type").onchange = drawFields; drawFields();
async function loadMeasurements() {
  const { profiles } = await api(M + "/measurements");
  table("#meaTable", ["Profile", "Type", "Fit", "Measurements", ""], profiles.map(p => { const d = typeof p.data === "string" ? JSON.parse(p.data) : p.data;
    return [esc(p.profile_name), esc(p.garment_type), esc(p.fit), esc(Object.entries(d).map(([k, v]) => `${k} ${v}`).join(", ")), `<button data-id="${p.id}">Delete</button>`]; }));
}
$("#meaFields").onsubmit = run(async () => {
  const measurements = {}; document.querySelectorAll("#meaFields input").forEach(i => measurements[i.name] = Number(i.value));
  await api(M + "/measurements", "POST", { profile_name: $("#m-name").value, garment_type: $("#m-type").value, fit: $("#m-fit").value, measurements });
  say("Measurements saved", true); loadMeasurements();
});
$("#meaTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return; await api(M + "/measurements/" + b.dataset.id, "DELETE"); loadMeasurements(); });

// ---------- orders ----------
async function loadOrders() {
  const { orders } = await api(`${M}/orders?view=${$("#o-view").value}`); $("#ordDetail").innerHTML = "";
  table("#ordTable", ["Order", "Date", "Status", "Payment", "Total", ""], orders.map(o => [esc(o.order_no), esc(day(o.created_at)), esc(o.status.replace(/_/g, " ")), esc(o.payment_status), money(o.total), `<button data-id="${o.id}">View</button>`]));
}
$("#o-view").onchange = run(loadOrders);
$("#ordTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return; const d = await api(`${M}/orders/${b.dataset.id}`), o = d.order;
  const cancellable = ["placed", "payment_confirmed", "processing"].includes(o.status) && o.payment_status !== "paid";
  $("#ordDetail").innerHTML = `<h2>${esc(o.order_no)}</h2><p>Progress: ${d.history.map(h => esc(h.status.replace(/_/g, " "))).join(" → ")}</p>` +
    d.shipments.map(s => `<p>Courier: ${esc(s.courier)} · Tracking number: ${esc(s.tracking_no)}</p>`).join("") +
    `<table class="tbl">${d.items.map(i => `<tr><td>${esc(i.product_name)}${i.is_made_to_measure ? " (made to measure)" : ""}</td><td>${i.qty}</td><td>${money(i.unit_price)}</td><td>${o.status === "delivered" ? `<button data-ret="${i.id}" data-qty="${i.qty}" data-name="${esc(i.product_name)}">Return / exchange</button>` : ""}</td></tr>`).join("")}</table>` +
    `<p>Total ${money(o.total)} (delivery ${money(o.delivery_charge)}, GST included ${money(o.tax)})</p>` +
    (o.confirmed_at ? `<a class="btn" target="_blank" href="${CONFIG.apiBase}${M}/orders/${o.id}/invoice">Open invoice</a> ` : "") + (d.shipments.length ? `<button class="btn ghost" data-track="${o.id}">Track shipment</button> ` : "") + (cancellable ? `<button class="btn ghost" data-cancel="${o.id}">Cancel order</button>` : "") + '<div id="trackBox"></div>';
});
$("#ordDetail").onclick = run(async e => {
  const rt = e.target.closest("[data-ret]");
  if (rt) {                                                      // inline return request form
    $("#trackBox").innerHTML = `<h3>Return or exchange: ${rt.dataset.name}</h3><form id="retForm" class="mgrform"><select id="rf-kind"><option value="return">Return</option><option value="replacement">Replacement</option><option value="refund">Refund</option></select>
      <select id="rf-reason"><option value="defective">Defective</option><option value="wrong_item">Wrong item</option><option value="size_issue">Size issue</option><option value="not_as_described">Not as described</option><option value="changed_mind">Changed my mind</option><option value="other">Other</option></select>
      <input id="rf-qty" type="number" min="1" max="${rt.dataset.qty}" value="1"><input id="rf-desc" placeholder="Tell us what happened"><label>Photos (optional, up to 3) <input id="rf-files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label><button class="btn">Send request</button></form>`;
    $("#retForm").onsubmit = run(async ev => {
      const photos = [];
      for (const f of [...$("#rf-files").files].slice(0, 3)) {   // 1) signed link  2) upload straight to storage
        const s = await api(M + "/uploads/sign", "POST", { contentType: f.type, size: f.size });
        const up = await fetch(s.uploadUrl, { method: "PUT", headers: { "Content-Type": f.type }, body: f }); if (!up.ok) throw new Error("Photo upload failed");
        photos.push(s.publicUrl);
      }
      await api(M + "/returns", "POST", { order_item_id: Number(rt.dataset.ret), kind: $("#rf-kind").value, reason: $("#rf-reason").value, qty: Number($("#rf-qty").value), description: $("#rf-desc").value, photo_urls: photos });
      say("Request sent. Track it under Returns.", true); open("returns");
    }); return;
  }
  const t = e.target.closest("[data-track]");
  if (t) {                                                       // live courier events when a courier service is on
    const r = await api(`${M}/orders/${t.dataset.track}/tracking`);
    const events = r.live ? r.live.events.map(x => `<li>${esc(day(x.date))} ${esc(x.activity || "")} ${esc(x.location || "")}</li>`).join("") : "";
    $("#trackBox").innerHTML = r.shipment ? `<p><b>${esc(r.shipment.courier)}</b> · ${esc(r.shipment.tracking_no)} · ${esc(r.live ? r.live.label : r.shipment.last_event || r.shipment.status || "")}${r.live && r.live.simulated ? " (demo tracking)" : ""}</p><ul>${events}</ul>` : "<p>No tracking yet.</p>"; return;
  }
  const b = e.target.closest("[data-cancel]"); if (!b || !confirm("Cancel this order?")) return; await api(`${M}/orders/${b.dataset.cancel}/cancel`, "POST"); say("Order cancelled", true); loadOrders(); });

// ---------- returns and refunds ----------
async function loadReturns() {
  const [{ returns }, pol] = await Promise.all([api(M + "/returns"), api("/api/policies")]);
  $("#retPolicy").textContent = `Return window: ${pol.returnWindowDays} days after delivery. ${pol.returnPolicy}`;
  table("#retTable", ["Order", "Item", "Type", "Status", "Refund", "Note"], returns.map(r => [esc(r.order_no), esc(r.product_name), esc(r.kind + " ×" + r.qty), esc(r.status.replace(/_/g, " ")) + (r.pickup_date ? " (pickup " + esc(day(r.pickup_date)) + ")" : ""),
    r.refund_status ? money(r.refund_amount) + " " + esc(r.refund_status) : "", esc(r.admin_note || "")]));
}

// ---------- wishlist, coupons, payments, notifications ----------
async function loadWishlist() {
  const { items } = await api(M + "/wishlist");
  table("#wishTable", ["Product", "Price", "Stock", "Alerts", ""], items.map(w => [`<a href="product.html?id=${w.id}">${esc(w.name)}</a>`, money(w.price), Number(w.stock) > 0 ? "In stock" : "Out of stock",
    `<label><input type="checkbox" data-id="${w.id}" data-k="b" ${w.notify_back_in_stock ? "checked" : ""}> back in stock</label> <label><input type="checkbox" data-id="${w.id}" data-k="p" ${w.notify_price_drop ? "checked" : ""}> price drop</label>`, `<button data-move="${w.id}">Move to bag</button> <button data-id="${w.id}">Remove</button>`]));
}
$("#wishTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.move) {                                          // only one size in stock: move it now. Several: go to the product page to choose.
    const { variants } = await api(`${M}/wishlist/${b.dataset.move}/variants`);
    if (!variants.length) return say("Sorry, this product is out of stock right now.");
    if (variants.length > 1) return (location.href = `product.html?id=${b.dataset.move}`);
    await api(M + "/cart", "POST", { variant_id: variants[0].id, qty: 1 }); await api(M + "/wishlist/" + b.dataset.move, "DELETE"); say("Moved to your bag", true); return loadWishlist();
  }
  await api(M + "/wishlist/" + b.dataset.id, "DELETE"); loadWishlist();
});
$("#wishTable").onchange = async e => {
  const row = e.target.closest("tr"), id = e.target.dataset.id; if (!id) return;
  try { await api(`${M}/wishlist/${id}/alerts`, "PATCH", { backInStock: row.querySelector('[data-k="b"]').checked, priceDrop: row.querySelector('[data-k="p"]').checked }); say("Saved", true); }
  catch (err) { e.target.checked = false; say(err.message); }
};
async function loadCoupons() {
  const ref = await api(M + "/referral");                        // "refer a friend" (only when the shop has switched it on)
  $("#refBox").innerHTML = ref.enabled ? `<h2>Refer a friend</h2><p>Share your code <b>${esc(ref.code)}</b> (or this link: <b>${esc(location.origin)}/account.html?ref=${esc(ref.code)}</b>). When a friend you refer gets their first order delivered, you get a ${money(ref.referrerReward)} coupon and they get ${money(ref.refereeReward)}.</p>
    <p class="msg ok">Friends rewarded so far: ${ref.rewarded.length}${ref.rewarded.length ? " (" + ref.rewarded.map(f => esc(f.friend)).join(", ") + ")" : ""}</p>` : "";
  const { coupons } = await api(M + "/coupons"); table("#coupTable", ["Code", "Offer", "Minimum order", "Valid until"], coupons.map(c => [esc(c.code), c.discount_type === "percent" ? c.discount_value + "% off" : money(c.discount_value) + " off", money(c.min_order), esc(day(c.ends_at) || "no end")])); }
async function loadPayments() { const { payments } = await api(M + "/payments"); table("#payTable", ["Order", "Method", "Amount", "Status", "Date"], payments.map(p => [esc(p.order_no), esc(p.gateway) + (p.is_mock ? " (simulated)" : ""), money(p.amount), esc(p.status), esc(day(p.created_at))])); }
async function loadNotes() { const { notifications } = await api(M + "/notifications"); table("#noteTable", ["", "Message", "When"], notifications.map(n => [n.is_read ? "" : "●", `<b>${esc(n.title)}</b> ${esc(n.body || "")}`, esc(day(n.created_at))])); }
$("#readAll").onclick = run(async () => { await api(M + "/notifications/read", "POST"); loadNotes(); });

if (CONFIG.apiBase === null) say("Backend not connected: set CONFIG.apiBase in js/config.js"); else open(location.hash.slice(1) || "profile");
$("#vForm").onsubmit = run(async () => {                         // gift voucher balance (the shop limits how often this can be tried)
  try { const v = await api(M + "/voucher?code=" + encodeURIComponent($("#v-code").value.trim())); $("#vMsg").className = "msg ok"; $("#vMsg").textContent = `Balance ${money(v.balance)}` + (v.ends_at ? `, valid until ${day(v.ends_at)}` : ""); }
  catch (err) { $("#vMsg").className = "msg"; $("#vMsg").textContent = err.message; }
});
