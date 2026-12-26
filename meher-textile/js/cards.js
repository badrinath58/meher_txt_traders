// cards.js — helpers shared by the homepage, shop, information and product pages: $, escH, money, toast, product card.
// (Staff pages and the account pages use ui.js instead. Never load both on one page: they define the same names.)
const $ = (s, el = document) => el.querySelector(s);
const escH = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));   // protects against XSS: every value goes through this
const money = n => "₹" + Number(n).toLocaleString("en-IN");
function toast(msg) { const t = $("#toast"); if (!t) return; t.textContent = msg; t.style.display = "block"; setTimeout(() => t.style.display = "none", 2200); }
// Simple garment drawing tinted with the product colour (stand-in when a product has no photo yet)
const shirt = c => `<svg viewBox="0 0 100 100"><path d="M30 12l-22 14 8 16 10-5v47h48V37l10 5 8-16-22-14q-6 8-20 8t-20-8z" fill="${c}" stroke="#2E2C2A" stroke-opacity=".25"/></svg>`;
const productHref = p => "product.html?" + (p.slug ? "slug=" + encodeURIComponent(p.slug) : "id=" + Number(p.id));

function card(p) {
  const off = p.mrp > p.price ? Math.round((1 - p.price / p.mrp) * 100) : 0;       // discount % is calculated, never typed in
  // Only show stock states we are sure about (never an inaccurate number)
  const stock = p.stock === 0 ? `<span class="out">Out of stock</span>` : p.stock <= 5 ? `<span class="low">Only ${Number(p.stock)} left</span>` : "";
  const rating = p.rating ? `<small class="stars">★ ${escH(p.rating)} (${Number(p.reviews)})</small>` : "", href = productHref(p), color = escH(p.color || "#C9B79C");
  return `<article class="card" data-id="${Number(p.id)}"><a href="${href}" class="pic" style="background:${color}33">${p.image ? `<img src="${escH(p.image)}" alt="${escH(p.name)}" loading="lazy">` : shirt(color)}${p.demo === false ? "" : '<span class="tag">Demo</span>'}</a>
    <div class="info"><h3><a href="${href}">${escH(p.name)}</a></h3><div class="price"><b>${money(p.price)}</b>${off ? `<s>${money(p.mrp)}</s><em>${off}% off</em>` : ""}</div>${rating}${stock}
    <a class="cardbtn${p.stock === 0 ? " off" : ""}" href="${href}">${p.stock === 0 ? "Sold out" : "Choose size"}</a></div></article>`;
}
// Subtle 3D: a product picture tilts a few degrees toward the pointer (skipped when the device asks for reduced motion)
if (!matchMedia("(prefers-reduced-motion: reduce)").matches && matchMedia("(hover: hover)").matches) {
  document.addEventListener("pointermove", e => { const pic = e.target.closest && e.target.closest(".card .pic"); if (!pic) return; const r = pic.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5; pic.style.transform = `perspective(700px) rotateY(${x * 8}deg) rotateX(${-y * 8}deg)`; });
  document.addEventListener("pointerout", e => { const pic = e.target.closest && e.target.closest(".card .pic"); if (pic) pic.style.transform = ""; });
}
const skeletons = n => '<div class="skel"></div>'.repeat(n);                  // shimmering placeholders shown while products load
// The demo notice only makes sense when no backend is connected
if (CONFIG.apiBase !== null) { const bar = document.querySelector(".demo-bar"); if (bar) bar.remove(); }
