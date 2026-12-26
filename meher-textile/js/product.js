// product.js — renders one product and handles every control on the page. ($, money, toast, escH and card come from cards.js.)

const qs = new URLSearchParams(location.search), pathSlug = (/^\/p\/([a-z0-9-]+)/.exec(location.pathname) || [])[1];
const id = Number(qs.get("id")) || 1, key = pathSlug || qs.get("slug") || id;     // readable address /p/<slug> (or ?slug=, or ?id=)
// Search-engine information: canonical address, description and structured product data (schema.org JSON-LD)
function seo(P) {
  const inStock = P.variants.some(v => v.stock > 0), imgs = (P.images || []).map(i => i.url), canon = P.slug ? location.origin + "/p/" + P.slug : location.href;
  const tag = (sel, make) => document.querySelector(sel) || document.head.appendChild(make());
  tag("link[rel=canonical]", () => Object.assign(document.createElement("link"), { rel: "canonical" })).href = canon;
  tag("meta[name=description]", () => Object.assign(document.createElement("meta"), { name: "description" })).content = `${P.name}. ${String(P.desc || "").slice(0, 140)}`;
  const ld = document.createElement("script"); ld.type = "application/ld+json";
  ld.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: P.name, sku: P.sku, description: P.desc || "", image: imgs, category: P.cat, brand: { "@type": "Brand", name: "Meher Textile Traders" },
    offers: { "@type": "Offer", priceCurrency: "INR", price: P.price, availability: "https://schema.org/" + (inStock ? "InStock" : "OutOfStock"), url: canon },
    ...(P.rating ? { aggregateRating: { "@type": "AggregateRating", ratingValue: P.rating, reviewCount: P.reviews.length } } : {}) });   // set as text, never parsed as HTML
  document.head.appendChild(ld);
}
// Extras: remember this product as "recently viewed", show related products, the review form, and saved measurement profiles
function extras(P) {
  try { const list = JSON.parse(localStorage.getItem("mt_recent") || "[]").filter(x => x !== P.id); list.unshift(P.id); localStorage.setItem("mt_recent", JSON.stringify(list.slice(0, 8))); } catch (e) { /* private mode: skip */ }
  if (P.related && P.related.length) { $("#relSec").hidden = false; $("#related").innerHTML = P.related.map(card).join(""); }
  $("#revBtn").onclick = () => { $("#revForm").hidden = !$("#revForm").hidden; };
  $("#revForm").onsubmit = async e => {
    e.preventDefault(); const m = $("#revMsg"); m.className = "msg";
    if (CONFIG.apiBase === null) { m.textContent = "Reviews need the backend connected."; return; }
    try { const r = await api("/api/me/reviews", "POST", { product_id: P.id, rating: Number($("#rv-stars").value), body: $("#rv-text").value }); m.className = "msg ok"; m.textContent = r.message; $("#revForm").hidden = true; }
    catch (err) { if (/sign in/i.test(err.message)) location.href = "account.html"; else m.textContent = err.message; }
  };
  $("#mtm").addEventListener("change", async () => {          // offer the customer's saved measurement profiles for this kind of garment
    if (!$("#mtm").checked || CONFIG.apiBase === null || $("#mProfile")) return;
    try {
      const { profiles } = await api("/api/me/measurements"), type = BOTTOM_CATS.includes(P.cat) ? "bottom" : "top", mine = profiles.filter(x => x.garment_type === type); if (!mine.length) return;
      const sel = document.createElement("select"); sel.id = "mProfile"; sel.innerHTML = '<option value="">Use a saved profile...</option>' + mine.map(x => `<option value="${Number(x.id)}">${escH(x.profile_name)}</option>`).join("");
      sel.onchange = () => { const x = mine.find(y => String(y.id) === sel.value); if (!x) return; const d = typeof x.data === "string" ? JSON.parse(x.data) : x.data;
        document.querySelectorAll("#mFields input").forEach(i => { if (d[i.name] != null) i.value = d[i.name]; }); if (x.fit) $("#fit").value = x.fit; };
      $("#mtmBox").prepend(sel);
    } catch (e) { /* not signed in: the profile picker simply does not appear */ }
  });
}
async function init(P) {
if (!P || !P.variants || !P.variants.length) { $("#pdp").innerHTML = "<p>Product not found. <a href='index.html'>Back to shop</a></p>"; return; }

// state: what the shopper has chosen
const S = { color: P.variants[0].color, size: null, qty: 1, view: 0, wish: false, cart: 0 };
document.title = P.name + " — Meher Textile Traders"; seo(P);

// A drawn garment per "photo". Real photos from cloud storage replace this in Phase 4.
function art(hex, view) {
  if (view === 3) return `<svg viewBox="0 0 100 100"><rect width="100" height="100" fill="${hex}"/><path d="M0 0L100 100M20 0L100 80M0 20L80 100" stroke="#000" stroke-opacity=".08" stroke-width="2"/></svg>`;
  const back = view === 1 ? `<path d="M40 14q10 8 20 0" fill="none" stroke="#000" stroke-opacity=".2"/>` : "";
  const w = view === 2 ? 0.7 : 1; // side view is narrower
  return `<svg viewBox="0 0 100 100"><g transform="translate(${50 - 50 * w} 0) scale(${w} 1)"><path d="M30 12l-22 14 8 16 10-5v47h48V37l10 5 8-16-22-14q-6 8-20 8t-20-8z" fill="${hex}" stroke="#2E2C2A" stroke-opacity=".3"/>${back}</g></svg>`;
}
// Real photo for this view+colour if one exists, otherwise the drawn placeholder
const TYPES = ["front", "back", "side", "fabric"];
function pic(i) {
  const img = (P.images || []).find(m => m.view_type === TYPES[i] && (!m.color || m.color === S.color));
  return img ? `<img src="${img.url}" alt="${P.name} ${P.views[i]}" loading="lazy">` : art(hexOf(), i);
}
const hexOf = () => P.variants.find(v => v.color === S.color).hex;
const variant = () => P.variants.find(v => v.color === S.color && v.size === S.size);

function render() {
  // header info
  $("#crumb").textContent = `Home / ${P.cat}`; $("#name").textContent = P.name;
  const off = Math.round((1 - P.price / P.mrp) * 100);
  $("#price").innerHTML = `<b>${money(P.price)}</b><s>${money(P.mrp)}</s><em>${off}% off</em>`;
  if (P.sale) $("#price").innerHTML += `<br><small class="sale">🏷 ${escH(P.sale.name)}: ${Number(P.sale.percent)}% off until ${escH(new Date(P.sale.ends_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }))}</small>`;   // a running sale
  $("#rate").textContent = `${"★".repeat(Math.round(P.rating))} ${P.rating ?? "No ratings yet"} (${P.reviews.length} reviews)`;
  $("#desc").textContent = P.desc; $("#colorName").textContent = S.color;
  // gallery: colour changes the image
  $("#thumbs").innerHTML = P.views.map((v, i) => `<button data-v="${i}" aria-label="${v}" aria-current="${i === S.view}">${pic(i)}</button>`).join("");
  $("#thumbs").innerHTML += `<button data-v="4" aria-label="3D fabric view" aria-current="${S.view === 4}"><b>3D</b></button>`;                    // drag-to-turn cloth (Three.js)
  if (S.view === 4) { $("#zoom").innerHTML = '<div id="fabric3d" style="width:100%;height:100%"></div>'; mountFabric($("#fabric3d"), hexOf()).catch(e => { $("#fabric3d").textContent = e.message; }); }
  else { unmountFabric(); $("#zoom").innerHTML = `<div class="inner">${pic(S.view)}</div>`; }
  // colours: available if any size has stock
  $("#colors").innerHTML = colorsOf(P).map(([c, h]) => {
    const any = P.variants.some(v => v.color === c && v.stock > 0);
    return `<button class="dot" data-c="${c}" style="background:${h}" aria-label="${c}${any ? "" : " (sold out)"}" aria-pressed="${c === S.color}"></button>`;
  }).join("");
  // sizes: disabled (struck) when that colour+size has no stock
  $("#sizes").innerHTML = SIZES.map(s => {
    const v = P.variants.find(x => x.color === S.color && x.size === s);
    return `<button data-s="${s}" ${v.stock === 0 ? "disabled" : ""} aria-pressed="${s === S.size}">${s}</button>`;
  }).join("");
  // stock message + SKU follow the chosen variant. Never show a number we cannot back up.
  const v = variant(), msg = $("#stockMsg");
  if (v && v.price !== undefined && v.price !== P.price) $("#price").innerHTML = `<b>${money(v.price)}</b>` + (P.mrp > v.price ? `<s>${money(P.mrp)}</s><em>${Math.round((1 - v.price / P.mrp) * 100)}% off</em>` : "");   // this colour/size has its own price
  if (!v) { msg.textContent = "Select a size to see availability."; $("#sku").textContent = P.sku + " (select size for exact SKU)"; }
  else {
    $("#sku").textContent = "SKU: " + v.sku;
    msg.textContent = v.stock <= 5 ? `Only ${v.stock} left in this size` : "In stock";
    msg.style.color = v.stock <= 5 ? "#9A5B2E" : "inherit";
  }
  $("#qty").textContent = S.qty; $("#addCart").disabled = $("#buyNow").disabled = !v;
}

// One click handler for gallery, colour, size and quantity (event delegation)
document.addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.v) S.view = +t.dataset.v;
  if (t.dataset.c) { S.color = t.dataset.c; S.size = null; S.qty = 1; }
  if (t.dataset.s) { S.size = t.dataset.s; S.qty = 1; }
  const v = variant();
  if (t.id === "plus") { if (v && S.qty < v.stock) S.qty++; else toast(v ? "No more stock in this size" : "Select a size first"); }
  if (t.id === "minus" && S.qty > 1) S.qty--;
  if (["plus", "minus"].includes(t.id) || t.dataset.v || t.dataset.c || t.dataset.s) render();
});

// Zoom: hover (mouse) or tap (touch) toggles 2x, centred on the pointer
const z = $("#zoom");
z.addEventListener("pointermove", e => { if (S.view === 4 || !z.classList.contains("on")) return; const r = z.getBoundingClientRect();
  $(".inner", z).style.transformOrigin = `${(e.clientX - r.left) / r.width * 100}% ${(e.clientY - r.top) / r.height * 100}%`; });
z.addEventListener("click", () => { if (S.view !== 4) z.classList.toggle("on"); });
z.addEventListener("mouseleave", () => z.classList.remove("on"));

// Made-to-measure: fields depend on garment type
const type = BOTTOM_CATS.includes(P.cat) ? "bottom" : "top";
$("#mFields").innerHTML = MEASURE_FIELDS[type].map(f => `<label>${f} (in)<input type="number" min="1" step="0.5" name="${f}"></label>`).join("");
$("#mtm").onchange = e => { $("#mtmBox").hidden = !e.target.checked; };

async function addToCart(go) {
  const v = variant(); if (!v) return toast("Select a size first");
  if ($("#mtm").checked) { // validate measurements before accepting a made-to-measure item
    const empty = [...document.querySelectorAll("#mFields input")].some(i => !(+i.value > 0));
    if (empty) return toast("Enter all measurements in inches");
  }
  if (CONFIG.apiBase === null) { S.cart += S.qty; $("#cartCount").textContent = S.cart; return toast(go ? "Checkout is off in demo mode" : "Added to cart (demo)"); }
  try {                                                  // saved in the database for the signed-in customer
    const mtm = $("#mtm").checked, measurements = {};
    if (mtm) document.querySelectorAll("#mFields input").forEach(i => measurements[i.name] = Number(i.value));
    const photos = [];
    if (mtm) for (const f of [...$("#m-photos").files].slice(0, 3)) {         // optional reference photos: 1) signed link  2) upload straight to storage
      const s = await api("/api/me/uploads/sign", "POST", { contentType: f.type, size: f.size, folder: "tailoring" });
      const up = await fetch(s.uploadUrl, { method: "PUT", headers: { "Content-Type": f.type }, body: f }); if (!up.ok) throw new Error("Photo upload failed");
      photos.push(s.publicUrl);
    }
    await api("/api/me/cart", "POST", { variant_id: v.id, qty: S.qty, mtm, measurement_data: mtm ? { measurements, fit: $("#fit").value, notes: $("#notes").value, photos } : null });
    S.cart += S.qty; $("#cartCount").textContent = S.cart;
    if (go) location.href = "cart.html"; else toast("Added to your bag");
  } catch (e) { if (/sign in/i.test(e.message)) location.href = "account.html"; else toast(e.message); }
}
$("#addCart").onclick = () => addToCart(false);
$("#buyNow").onclick = () => addToCart(true);
$("#cartBtn").onclick = () => CONFIG.apiBase === null ? toast("Cart page needs the backend connected") : location.href = "cart.html";
$("#wish").onclick = async e => {
  S.wish = !S.wish; e.target.textContent = (S.wish ? "♥" : "♡") + " Wishlist"; e.target.setAttribute("aria-pressed", S.wish);
  if (CONFIG.apiBase === null) return toast("Saved (demo only)");
  try { await api("/api/me/wishlist/" + P.id, S.wish ? "POST" : "DELETE"); toast(S.wish ? "Saved to your wishlist" : "Removed from wishlist"); }
  catch (err) { S.wish = !S.wish; e.target.textContent = (S.wish ? "♥" : "♡") + " Wishlist"; if (/sign in/i.test(err.message)) location.href = "account.html"; else toast(err.message); }
};

// PIN check: with the backend connected, the courier service answers. Without it, a clearly labelled demo estimate.
$("#pinBtn").onclick = async () => {
  const pin = $("#pin").value.trim(), out = $("#pinMsg");
  if (!/^[1-9][0-9]{5}$/.test(pin)) { out.textContent = "Enter a valid 6-digit PIN code."; return; }
  if (CONFIG.apiBase !== null) {
    try {
      const r = await api("/api/delivery/check?pincode=" + pin);
      out.textContent = r.serviceable === null ? "Delivery check is not available yet." : !r.serviceable ? "Sorry, we cannot deliver to this PIN code yet."
        : "Delivery available" + (r.etaDays ? `, usually in about ${r.etaDays} days` : "") + (r.mock ? " (demo estimate)" : "") + ".";
    } catch (e) { out.textContent = e.message; }
    return;
  }
  const days = 2 + (+pin[0] % 4), d = new Date(Date.now() + days * 864e5);
  out.textContent = `Delivery available (demo estimate): by ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}. Real courier check is off.`;
};

// Reviews: average bar chart + list
const counts = [5, 4, 3, 2, 1].map(n => P.reviews.filter(r => r.stars === n).length);
$("#reviews").innerHTML = `<div class="bars">${[5, 4, 3, 2, 1].map((n, i) => `<div class="bar"><span>${n}★</span><i><u style="width:${counts[i] / P.reviews.length * 100}%"></u></i><span>${counts[i]}</span></div>`).join("")}</div>` +
  P.reviews.map(r => `<div class="rev"><b>${r.name}</b> <small>${"★".repeat(r.stars)}${r.verified ? " · Verified purchase" : ""}</small><p>${r.text}</p></div>`).join("");

if (P.digital) { document.querySelector(".toggle").hidden = true; document.querySelector(".pin").hidden = true; }   // a gift voucher has no tailoring and no delivery
render();
extras(P);
}
loadProduct(key).then(init); // fetch (API or demo), then draw the page
