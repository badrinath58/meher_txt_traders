// main.js — homepage behaviour. Shared helpers ($, toast, money, card) are in cards.js; server calls go through api.js.
// Draw the homepage from loadHome(): banners, product sections, reviews and categories all come from one place.
const mtGet = (key) => { try { return JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) { return []; } };      // small UI memory only (never business data)
async function renderHome() {
  document.querySelectorAll("[data-tag]").forEach(g => { g.innerHTML = skeletons(4); });
  const home = await loadHome();
  document.querySelectorAll("[data-tag]").forEach(g => {
    const list = g.dataset.tag === "arrivals" ? home.arrivals || [] : (home.sections && home.sections[g.dataset.tag]) || [];
    const sec = g.closest("section");
    if (!list.length && sec.hasAttribute("data-hide-empty")) { sec.hidden = true; return; }         // optional sections disappear when empty
    g.innerHTML = list.length ? list.map(card).join("") : `<p class="placeholder">${home.error ? "Products could not be loaded." : "Nothing here yet."}</p>`;
  });
  const catLinks = home.categories.map(c => c.slug ? `<a href="shop.html?category=${encodeURIComponent(c.slug)}">${escH(c.name)}</a>` : `<a href="#" data-cat>${escH(c.name)}</a>`).join("");
  $("#drawerLinks").innerHTML = catLinks; $("#cats").innerHTML = catLinks;
  const b = home.banners[0];                                   // the first scheduled banner is shown as a promo strip
  if (b) { const p = $("#promo"); p.hidden = false; p.innerHTML = `<b></b> <span></span>`; p.firstChild.textContent = b.title; p.lastChild.textContent = b.subtitle || ""; if (b.link_url) p.href = b.link_url; }
  const rv = home.reviews || [];
  if (rv.length) $("#reviews").innerHTML = rv.map(r => `<blockquote class="rev"><div>${"★".repeat(r.rating)}</div><p>${escH(r.body || "")}</p><small>${escH(r.who)} on <a href="product.html?slug=${encodeURIComponent(r.slug)}">${escH(r.product)}</a></small></blockquote>`).join("");
  else $("#reviews").closest("section").hidden = true;
  if (CONFIG.apiBase !== null) {                               // "recently viewed" (ids remembered in this browser) and "recommended"
    const seen = mtGet("mt_recent").slice(0, 8).join(",");
    try {
      if (seen) { const r = await api("/api/shop/by-ids?ids=" + seen); if (r.products.length) { $("#recent").innerHTML = r.products.map(card).join(""); $("#recent").closest("section").hidden = false; } }
      const rec = await api("/api/shop/recommended?ids=" + seen); if (rec.products.length) { $("#recommended").innerHTML = rec.products.map(card).join(""); $("#recommended").closest("section").hidden = false; }
    } catch (e) { /* optional sections */ }
  }
}
renderHome();

// Hamburger drawer
const drawer = $("#drawer"), scrim = $("#scrim");
const closeDrawer = () => { drawer.classList.remove("open"); scrim.classList.remove("open"); };
$("#menuBtn").onclick = () => { drawer.classList.add("open"); scrim.classList.add("open"); };
scrim.onclick = closeDrawer;
document.addEventListener("click", e => {
  if (e.target.closest("#cartBtn")) { if (CONFIG.apiBase === null) toast("Checkout is off in demo mode"); else location.href = "cart.html"; }
  if (e.target.closest("[data-cat]")) { e.preventDefault(); toast("Category pages need the backend connected"); closeDrawer(); }
});

// Search: suggestions come from the server (demo data when no backend); Enter opens the results page; recent searches are remembered in this browser
const box = $("#sug"), input = $("#q"); let timer;
const saveSearch = t => { const list = [t, ...mtGet("mt_searches").filter(x => x !== t)].slice(0, 5); try { localStorage.setItem("mt_searches", JSON.stringify(list)); } catch (e) { /* private mode */ } };
function showBox(html) { box.innerHTML = html; box.style.display = html ? "block" : "none"; }
input.addEventListener("focus", () => { if (!input.value.trim() && CONFIG.apiBase !== null) showBox(mtGet("mt_searches").map(s => `<a href="shop.html?q=${encodeURIComponent(s)}">🕘 ${escH(s)}</a>`).join("")); });
input.addEventListener("input", () => {
  clearTimeout(timer); const v = input.value.trim();
  if (CONFIG.apiBase === null) {                               // demo mode: filter the demo list in the browser
    return showBox(v ? DEMO_PRODUCTS.filter(p => (p.name + p.cat).toLowerCase().includes(v.toLowerCase())).slice(0, 5).map(p => `<a href="product.html?id=${p.id}">${escH(p.name)} <small>in ${escH(p.cat)}</small></a>`).join("") : "");
  }
  if (v.length < 2) return showBox("");
  timer = setTimeout(async () => {                             // wait 250 ms after typing stops, so we do not call the server on every key
    try { const r = await api("/api/shop/suggest?q=" + encodeURIComponent(v));
      showBox(r.categories.map(c => `<a href="shop.html?category=${encodeURIComponent(c.slug)}">${escH(c.name)} <small>category</small></a>`).join("") + r.products.map(p => `<a href="product.html?slug=${encodeURIComponent(p.slug)}">${escH(p.name)} <small>in ${escH(p.cat)}</small></a>`).join("")); } catch (e) { showBox(""); }
  }, 250);
});
input.addEventListener("keydown", e => { if (e.key !== "Enter" || !input.value.trim()) return; if (CONFIG.apiBase === null) return toast("The search page needs the backend connected"); saveSearch(input.value.trim()); location.href = "shop.html?q=" + encodeURIComponent(input.value.trim()); });
document.addEventListener("click", e => { if (!e.target.closest(".search")) showBox(""); });

// Hero swatches tilt toward the pointer (subtle 3D, skipped for reduced motion)
const sw = $("#swatches");
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  sw.addEventListener("pointermove", e => {
    const r = sw.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    sw.querySelectorAll(".sw").forEach((s, i) => s.style.transform = `rotateY(${x * 18}deg) rotateX(${-y * 14}deg) translateZ(${i * 18}px)`);
  });
  if (window.gsap) gsap.from(".sw", { y: 40, opacity: 0, duration: .9, stagger: .15, ease: "power2.out" });   // the one page-load moment
}
