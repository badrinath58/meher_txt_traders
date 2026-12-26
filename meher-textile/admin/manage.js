// manage.js — products, stock, raw materials, merchants and banners. The server decides who may do what; this page just shows its answers.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); // XSS protection for every value
const money = n => "₹" + Number(n).toLocaleString("en-IN");
const say = (t, ok) => { const m = $("#msg"); m.textContent = t; m.className = "msg" + (ok ? " ok" : ""); };
// Build a table: heads = column titles, rows = arrays of already-safe HTML strings
const table = (el, heads, rows) => $(el).innerHTML = "<tr>" + heads.map(h => `<th>${h}</th>`).join("") + "</tr>" + rows.map(r => "<tr>" + r.map(c => `<td>${c}</td>`).join("") + "</tr>").join("");
const opts = (list, val, label) => list.map(x => `<option value="${esc(x[val])}">${esc(typeof label === "function" ? label(x) : x[label])}</option>`).join("");
// Run an action; show its error message instead of failing silently
const run = fn => async e => { if (e && e.preventDefault) e.preventDefault(); try { await fn(e); } catch (err) { say(err.message); } };

// ---------- tabs ----------
const LOADERS = { products: loadProducts, stock: loadStock, raw: loadRaw, merchants: loadMerchants, banners: loadBanners };
function open(t) {
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  Object.keys(LOADERS).forEach(k => $("#t-" + k).hidden = k !== t); say(""); LOADERS[t]().catch(err => say(err.message));
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) open(b.dataset.t); };

// ---------- products ----------
async function loadProducts() {
  const [{ categories }, { products }] = await Promise.all([api("/api/admin/categories"), api("/api/admin/products")]);
  $("#p-cat").innerHTML = opts(categories, "id", "name"); $("#i-prod").innerHTML = opts(products, "id", p => `${p.name} (${p.sku})`);
  table("#prodTable", ["Name", "SKU", "Category", "Price", "Stock", "Tags", "Status", ""], products.map(p => [esc(p.name) + (p.is_demo ? " <small>(demo)</small>" : ""), esc(p.sku), esc(p.category),
    money(p.selling_price), p.stock, esc(p.tags || ""), p.is_active ? "Live" : "Hidden", `<button data-id="${p.id}" data-on="${p.is_active ? 0 : 1}">${p.is_active ? "Hide" : "Show"}</button> <button data-edit="${p.id}">Edit</button>`]));
  loadCategories();
}
let editingId = null;
$("#prodTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.edit) return openEditor(b.dataset.edit);
  await api("/api/admin/products/" + b.dataset.id, "PATCH", { is_active: b.dataset.on === "1" }); loadProducts();
});
// Edit screen: product details, GST and tags, plus its colours/sizes with stock and cost price
async function openEditor(id) {
  const { product: p, variants, images } = await api("/api/admin/products/" + id); editingId = p.id;
  $("#editForm").hidden = false; $("#variantBox").hidden = false; $("#editHint").textContent = `Editing ${p.name} (${p.sku})`;
  $("#ed-name").value = p.name; $("#ed-desc").value = p.description || ""; $("#ed-mrp").value = p.mrp; $("#ed-price").value = p.selling_price; $("#ed-gst").value = p.gst_rate ?? ""; $("#ed-brand").value = p.brand || ""; $("#ed-tags").value = p.tags || "";
  table("#varTable", ["SKU", "Colour", "Size", "In stock", "Cost price", "Own price", ""], variants.map(v => [esc(v.sku), `<i style="background:${esc(v.hex)};display:inline-block;width:12px;height:12px"></i> ${esc(v.color)}`, esc(v.size), v.quantity, money(v.cost_price), v.price_override ? money(v.price_override) : "same as product", `<button data-price="${v.id}">Set price</button> <button data-cost="${v.id}">Change cost</button> <button data-vt="${v.id}" data-on="${v.is_active ? 0 : 1}">${v.is_active ? "Hide" : "Show"}</button>`]));
  table("#imgTable", ["Colour", "View", "Photo", ""], images.map(i => [esc(i.color || "all"), esc(i.view_type), `<a href="${esc(i.url)}" target="_blank" rel="noopener">open</a>`, `<button data-delimg="${i.id}">Delete</button>`]));
  $("#editForm").scrollIntoView({ behavior: "smooth" });
}
$("#editForm").onsubmit = run(async () => {
  await api("/api/admin/products/" + editingId, "PATCH", { name: $("#ed-name").value, description: $("#ed-desc").value, mrp: Number($("#ed-mrp").value), selling_price: Number($("#ed-price").value),
    gst_rate: $("#ed-gst").value, brand: $("#ed-brand").value, tags: $("#ed-tags").value.split(",").map(s => s.trim()).filter(Boolean) });
  say("Saved. If the price went down, wishlist customers who asked for price-drop alerts are notified.", true); loadProducts();
});
$("#imgTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b || !confirm("Delete this photo?")) return; await api("/api/admin/product-images/" + b.dataset.delimg, "DELETE"); openEditor(editingId); });
$("#varTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.price) { const v = prompt("Price for this colour/size only (leave empty to use the product price):"); if (v === null) return; await api("/api/admin/variants/" + b.dataset.price, "PATCH", { price_override: v.trim() === "" ? null : Number(v) }); return openEditor(editingId); }
  if (b.dataset.vt) { await api("/api/admin/variants/" + b.dataset.vt, "PATCH", { is_active: b.dataset.on === "1" }); return openEditor(editingId); }   // hide/show a colour+size in the shop
  const c = Number(prompt("New cost price:")); if (!(c >= 0)) return; await api(`/api/admin/inventory/${b.dataset.cost}/cost`, "PATCH", { cost_price: c }); openEditor(editingId); });
$("#varForm").onsubmit = run(async () => {
  await api(`/api/admin/products/${editingId}/variants`, "POST", { color: $("#vr-color").value, hex: $("#vr-hex").value.trim(), size: $("#vr-size").value, qty: Number($("#vr-qty").value), cost: Number($("#vr-cost").value) });
  $("#varForm").reset(); say("Colour/size added", true); openEditor(editingId);
});
// Categories
async function loadCategories() {
  const { categories } = await api("/api/admin/categories"), name = id => (categories.find(c => c.id === id) || {}).name || "";
  $("#ct-parent").innerHTML = '<option value="">Top level</option>' + opts(categories.filter(c => !c.parent_id), "id", "name");
  table("#catTable", ["Name", "Inside", "Status", ""], categories.map(c => [esc(c.name), esc(name(c.parent_id)), c.is_active ? "Shown" : "Hidden", `<button data-id="${c.id}" data-rename="1" data-name="${esc(c.name)}">Rename</button> <button data-id="${c.id}" data-on="${c.is_active ? 0 : 1}">${c.is_active ? "Hide" : "Show"}</button>`]));
}
$("#catForm").onsubmit = run(async () => { await api("/api/admin/categories", "POST", { name: $("#ct-name").value, parent_id: $("#ct-parent").value || null }); $("#catForm").reset(); say("Category added", true); loadCategories(); });
$("#catTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.rename) { const n = prompt("New name:", b.dataset.name); if (!n) return; await api("/api/admin/categories/" + b.dataset.id, "PATCH", { name: n }); }
  else await api("/api/admin/categories/" + b.dataset.id, "PATCH", { is_active: b.dataset.on === "1" });
  loadCategories();
});
$("#prodForm").onsubmit = run(async () => {
  // "Sand:#C9B79C, Navy:#1F2A44" + "S,M,L" becomes one variant per colour and size
  const colors = $("#p-colors").value.split(",").map(s => s.trim().split(":")).filter(c => c[0]);
  const sizes = $("#p-sizes").value.split(",").map(s => s.trim()).filter(Boolean);
  const variants = colors.flatMap(([color, hex]) => sizes.map(size => ({ color, hex: (hex || "").trim(), size, qty: Number($("#p-qty").value), cost: Number($("#p-cost").value) })));
  await api("/api/admin/products", "POST", { sku: $("#p-sku").value.trim(), name: $("#p-name").value, category_id: $("#p-cat").value, mrp: Number($("#p-mrp").value), selling_price: Number($("#p-price").value),
    gst_rate: $("#p-gst").value, description: $("#p-desc").value, brand: $("#p-brand").value, tags: $("#p-tags").value.split(",").map(s => s.trim()).filter(Boolean), variants });
  $("#prodForm").reset(); say("Product added", true); loadProducts();
});
$("#imgForm").onsubmit = run(async () => {
  let url = $("#i-url").value.trim(); const f = $("#i-file").files[0];
  if (f) {                                                    // 1) ask for a signed link  2) send the file straight to storage
    const s = await api("/api/admin/uploads/sign", "POST", { contentType: f.type, size: f.size });
    const up = await fetch(s.uploadUrl, { method: "PUT", headers: { "Content-Type": f.type }, body: f }); if (!up.ok) throw new Error("Upload failed");
    url = s.publicUrl;
  }
  await api(`/api/admin/products/${$("#i-prod").value}/images`, "POST", { color: $("#i-color").value.trim(), view_type: $("#i-view").value, url });  // 3) save the address
  $("#imgForm").reset(); say("Photo added", true);
});

// ---------- finished stock ----------
async function loadStock() {
  const [{ inventory }, v] = await Promise.all([api("/api/admin/inventory"), api("/api/admin/inventory-valuation")]);
  $("#a-var").innerHTML = opts(inventory, "variant_id", i => `${i.name} ${i.color} ${i.size} (${i.quantity})`);
  $("#valuation").textContent = `Stock value at cost: ${money(v.total)}`;
  table("#stockTable", ["Product", "SKU", "Colour", "Size", "In stock", "Reserved", "Location", ""], inventory.map(i => [esc(i.name), esc(i.sku), esc(i.color), esc(i.size),
    `<span class="${i.low ? "low" : ""}">${i.quantity}${i.out_of_stock ? " (out)" : i.low ? " (low)" : ""}</span>`, i.reserved_qty, esc(i.location || ""), `<button data-v="${i.variant_id}">History</button>`]));
}
$("#stockTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return; const { history } = await api(`/api/admin/inventory/${b.dataset.v}/history`);
  table("#histTable", ["When", "Type", "Change", "Note"], history.map(h => [new Date(h.created_at).toLocaleString("en-IN"), esc(h.type), h.qty_change, esc(h.note)]));
});
$("#adjForm").onsubmit = run(async () => {
  await api("/api/admin/inventory/adjust", "POST", { variant_id: $("#a-var").value, type: $("#a-type").value, change: Number($("#a-change").value), note: $("#a-note").value });
  $("#adjForm").reset(); say("Stock updated", true); loadStock();
});

// ---------- raw materials ----------
async function loadRaw() {
  const { items } = await api("/api/admin/raw-materials");
  table("#rawTable", ["SKU", "Name", "Type", "Quantity", "Unit", "Location", ""], items.map(r => [esc(r.sku), esc(r.name), esc(r.category), `<span class="${r.low ? "low" : ""}">${r.quantity}${r.low ? " (low)" : ""}</span>`,
    esc(r.unit), esc(r.storage_location || ""), `<button data-id="${r.id}">Adjust</button>`]));
}
$("#rawForm").onsubmit = run(async () => {
  await api("/api/admin/raw-materials", "POST", { sku: $("#r-sku").value.trim(), name: $("#r-name").value, category: $("#r-cat").value, unit: $("#r-unit").value, quantity: $("#r-qty").value || 0,
    purchase_price: $("#r-price").value || 0, reorder_threshold: $("#r-th").value || 0, storage_location: $("#r-loc").value });
  $("#rawForm").reset(); say("Item added", true); loadRaw();
});
$("#rawTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  const change = Number(prompt("Change in quantity (use - for used/removed):")); if (!change) return; const note = prompt("Reason:"); if (!note) return;
  await api(`/api/admin/raw-materials/${b.dataset.id}/adjust`, "POST", { change, note }); loadRaw();
});

// ---------- merchants ----------
async function loadMerchants() {
  const [{ merchants }, { purchases }] = await Promise.all([api("/api/admin/merchants"), api("/api/admin/purchases")]);
  $("#u-mer").innerHTML = $("#y-mer").innerHTML = opts(merchants, "id", m => `${m.merchant_code} ${m.name}`);
  table("#merTable", ["ID", "Name", "Phone", "GSTIN", "Outstanding", ""], merchants.map(m => [esc(m.merchant_code), esc(m.name), esc(m.phone || ""), esc(m.gstin || ""), money(m.outstanding),
    `<button data-st="${m.id}">Statement</button> <button data-me="${m.id}" data-name="${esc(m.name)}" data-phone="${esc(m.phone || "")}" data-email="${esc(m.email || "")}" data-gstin="${esc(m.gstin || "")}">Edit</button>`]));
  table("#purTable", ["Invoice", "Merchant", "Date", "Total", "Status", ""], purchases.map(p => [esc(p.invoice_no), esc(p.merchant), esc(String(p.purchase_date).slice(0, 10)), money(p.total_amount), esc(p.status),
    (p.status === "accepted" ? "" : `<button data-id="${p.id}">Inspect and accept</button>`) + (p.has_invoice ? ` <button data-inv="${p.id}">Invoice</button>` : "")]));
  fillItems();
}
async function fillItems() {                                  // the "item" list depends on raw material vs garment
  if ($("#u-kind").value === "raw") { const { items } = await api("/api/admin/raw-materials"); $("#u-item").innerHTML = opts(items, "id", r => `${r.name} (${r.unit})`); }
  else { const { inventory } = await api("/api/admin/inventory"); $("#u-item").innerHTML = opts(inventory, "variant_id", i => `${i.name} ${i.color} ${i.size}`); }
}
$("#u-kind").onchange = run(fillItems);
$("#merForm").onsubmit = run(async () => {
  await api("/api/admin/merchants", "POST", { name: $("#m-name").value, business_name: $("#m-biz").value, phone: $("#m-phone").value, email: $("#m-email").value, gstin: $("#m-gst").value, address: $("#m-addr").value });
  $("#merForm").reset(); say("Merchant added", true); loadMerchants();
});
$("#purForm").onsubmit = run(async () => {
  const raw = $("#u-kind").value === "raw", id = Number($("#u-item").value); let invoiceKey;
  const file = $("#u-file").files[0];
  if (file) {                                                    // supplier invoice goes to a PRIVATE bucket through a signed link
    const s = await api("/api/admin/purchases/invoice-upload", "POST", { contentType: file.type, size: file.size });
    const up = await fetch(s.uploadUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file }); if (!up.ok) throw new Error("Invoice upload failed");
    invoiceKey = s.key;
  }
  const r = await api("/api/admin/purchases", "POST", { merchant_id: $("#u-mer").value, invoice_no: $("#u-inv").value, purchase_date: $("#u-date").value, invoice_file_key: invoiceKey,
    items: [{ [raw ? "raw_material_id" : "variant_id"]: id, qty_received: Number($("#u-qty").value), unit_price: Number($("#u-price").value) }] });
  $("#purForm").reset(); say(`Recorded. Total ${money(r.total)}. Stock changes only after you accept it below.`, true); loadMerchants();
});
$("#purTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.inv) { const r = await api(`/api/admin/purchases/${b.dataset.inv}/invoice-link`); window.open(r.url, "_blank", "noopener"); return; }   // short-lived private link const { items } = await api("/api/admin/purchases/" + b.dataset.id);
  const rejected = items.map(i => ({ id: i.id, qty_rejected: Number(prompt(`${i.name}: received ${i.qty_received}. How many are rejected? (0 if none)`, "0")) || 0 }));
  await api(`/api/admin/purchases/${b.dataset.id}/accept`, "POST", { items: rejected }); say("Accepted. Stock updated.", true); loadMerchants();
});
$("#payForm").onsubmit = run(async () => {
  await api("/api/admin/merchant-payments", "POST", { merchant_id: $("#y-mer").value, amount: Number($("#y-amt").value), paid_on: $("#y-date").value, method: $("#y-method").value, txn_reference: $("#y-ref").value });
  $("#payForm").reset(); say("Payment recorded", true); loadMerchants();
});

// ---------- banners ----------
async function loadBanners() {
  const { banners } = await api("/api/admin/banners");
  table("#banTable", ["Title", "Shows from", "Until", "Status", ""], banners.map(b => [esc(b.title), esc(b.starts_at ? String(b.starts_at).slice(0, 16) : "always"), esc(b.ends_at ? String(b.ends_at).slice(0, 16) : "no end"),
    b.is_active ? "On" : "Off", `<button data-id="${b.id}" data-on="${b.is_active ? 0 : 1}">${b.is_active ? "Turn off" : "Turn on"}</button> <button data-del="${b.id}">Delete</button>`]));
}
$("#banForm").onsubmit = run(async () => {
  const dt = v => v ? v.replace("T", " ") + ":00" : null;     // browser format -> MySQL format
  await api("/api/admin/banners", "POST", { title: $("#b-title").value, subtitle: $("#b-sub").value, link_url: $("#b-link").value, starts_at: dt($("#b-start").value), ends_at: dt($("#b-end").value) });
  $("#banForm").reset(); say("Banner added", true); loadBanners();
});
$("#banTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.del) await api("/api/admin/banners/" + b.dataset.del, "DELETE"); else await api("/api/admin/banners/" + b.dataset.id, "PATCH", { is_active: b.dataset.on === "1" });
  loadBanners();
});

// Merchant statement and edit (blank answers keep the old value)
$("#merTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.st) {
    const s = await api(`/api/admin/merchants/${b.dataset.st}/statement`), m = s.merchant;
    $("#merDetail").innerHTML = `<h2>Statement: ${esc(m.name)}</h2><p class="msg ok">Outstanding ${money(m.outstanding)}</p><table class="tbl" id="stP"></table><table class="tbl" id="stY"></table><h3>Supplied to us</h3><table class="tbl" id="stS"></table>`;
    table("#stS", ["Item", "Accepted quantity", "Last purchase"], (s.supplied || []).map(x => [esc(x.item), x.accepted, esc(String(x.last_purchase).slice(0, 10))]));
    table("#stP", ["Invoice", "Date", "Total", "Status"], s.purchases.map(p => [esc(p.invoice_no), esc(String(p.purchase_date).slice(0, 10)), money(p.total_amount), esc(p.status)]));
    table("#stY", ["Paid on", "Amount", "Method", "Reference"], s.payments.map(p => [esc(String(p.paid_on).slice(0, 10)), money(p.amount), esc(p.method || ""), esc(p.txn_reference || "")])); return;
  }
  const ask = (label, cur) => { const v = prompt(`${label} (blank = keep):`, cur); return v === null ? undefined : v.trim() || cur; };
  const body = { name: ask("Name", b.dataset.name), phone: ask("Phone", b.dataset.phone), email: ask("Email", b.dataset.email), gstin: ask("GSTIN", b.dataset.gstin) };
  if (Object.values(body).includes(undefined)) return;
  await api("/api/admin/merchants/" + b.dataset.me, "PATCH", body); say("Merchant updated", true); loadMerchants();
});
if (CONFIG.apiBase === null) say("Backend not connected: set CONFIG.apiBase in js/config.js"); else open("products");
