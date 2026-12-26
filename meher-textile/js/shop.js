// shop.js — product listing. The filters live in the address (shop.html?category=...&size=M), so a page can be shared, bookmarked and used with the Back button.
// The server does the searching and sorting; this page only draws the answer.
const params = new URLSearchParams(location.search);
const msg = t => { $("#msg").textContent = t; };
async function load() {
  if (CONFIG.apiBase === null) return msg("The shop page needs the backend connected. Set CONFIG.apiBase in js/config.js");
  $("#results").innerHTML = skeletons(8);
  const facets = await api("/api/shop/facets");
  const kids = id => facets.categories.filter(c => c.parent_id === id);                  // sub-categories are shown indented under their parent
  const options = (list, depth = 0) => list.map(c => `<option value="${escH(c.slug)}">${"— ".repeat(depth)}${escH(c.name)}</option>${options(kids(c.id), depth + 1)}`).join("");
  $("#f-category").innerHTML += options(facets.categories.filter(c => !c.parent_id));
  $("#f-size").innerHTML += facets.sizes.map(s => `<option>${escH(s)}</option>`).join("");
  $("#f-brand").innerHTML += (facets.brands || []).map(b => `<option>${escH(b)}</option>`).join("");
  $("#f-color").innerHTML += facets.colors.map(c => `<option>${escH(c.color)}</option>`).join("");
  if (facets.price && facets.price.lo !== null) { $("#f-min").placeholder = "from " + Math.floor(facets.price.lo); $("#f-max").placeholder = "up to " + Math.ceil(facets.price.hi); }
  for (const [k, id] of [["q", "f-q"], ["category", "f-category"], ["min", "f-min"], ["max", "f-max"], ["size", "f-size"], ["color", "f-color"], ["brand", "f-brand"], ["sort", "f-sort"]]) if (params.get(k)) $("#" + id).value = params.get(k);
  $("#f-stock").checked = params.get("stock") === "1";
  const cat = facets.categories.find(c => c.slug === params.get("category"));
  $("#title").textContent = params.get("q") ? `Results for "${params.get("q")}"` : cat ? cat.name : "All products";           // textContent: safe even if the text contains HTML
  document.title = $("#title").textContent + " — Meher Textile Traders";
  const r = await api("/api/shop/products?" + params.toString());
  $("#count").textContent = r.total ? `${r.total} product${r.total === 1 ? "" : "s"}` : "";
  $("#results").innerHTML = r.products.length ? r.products.map(card).join("") : '<p class="placeholder">No products match. Try removing a filter.</p>';
  if (r.pages > 1) {                                                                  // simple Previous / Next pages
    $("#pager").hidden = false; $("#pageNo").textContent = `Page ${r.page} of ${r.pages}`;
    const go = (el, n, on) => { const p = new URLSearchParams(params); p.set("page", n); el.href = "shop.html?" + p; el.style.visibility = on ? "visible" : "hidden"; };
    go($("#prev"), r.page - 1, r.page > 1); go($("#next"), r.page + 1, r.page < r.pages);
  }
  try { const seen = JSON.parse(localStorage.getItem("mt_recent") || "[]").slice(0, 8).join(",");
    if (seen) { const v = await api("/api/shop/by-ids?ids=" + seen); if (v.products.length) { $("#recent").innerHTML = v.products.map(card).join(""); $("#recentBox").hidden = false; } } } catch (e) { /* optional */ }
}
$("#filters").onsubmit = e => {
  e.preventDefault(); const p = new URLSearchParams();
  for (const [k, v] of new FormData(e.target)) if (String(v).trim()) p.set(k, String(v).trim());
  if (p.get("sort") === "newest") p.delete("sort");
  location.href = "shop.html" + (p.toString() ? "?" + p : "");                         // page 1 of the new filters
};
load().catch(e => msg(e.message));
