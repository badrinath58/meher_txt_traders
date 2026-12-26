// api.js — the ONLY place the website talks to the backend. Every page uses these helpers.
// credentials:"include" sends the login cookie; X-MT-CSRF is the header the server requires on POST/PATCH.
async function api(path, method = "GET", body) {
  if (CONFIG.apiBase === null) throw new Error("Backend not connected. Set CONFIG.apiBase in js/config.js");
  const res = await fetch(CONFIG.apiBase + path, {
    method, credentials: "include",
    headers: { "Content-Type": "application/json", "X-MT-CSRF": "1" },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}
// Product page data: from the API when connected, otherwise the demo data (same shape).
async function loadProduct(key) {                       // key = number (id) or readable slug
  if (CONFIG.apiBase === null) return getProduct(Number(key));
  try { return await api("/api/products/" + encodeURIComponent(key)); } catch (e) { return null; }
}
// Colours come from the variants (the API has no fixed colour list)
function colorsOf(p) {
  const seen = new Map(); p.variants.forEach(v => seen.set(v.color, v.hex)); return [...seen];
}

// Homepage data: banners + product sections + categories. API when connected, demo data otherwise.
async function loadHome() {
  if (CONFIG.apiBase === null) {
    const by = t => DEMO_PRODUCTS.filter(p => p.tags.includes(t));
    return { banners: [], sections: { new: by("new"), offer: by("offer"), trend: by("trend"), best: by("best") }, categories: DEMO_CATEGORIES.map(name => ({ name })) };
  }
  try { return await api("/api/home"); } catch (e) { return { banners: [], sections: {}, categories: [], error: true }; }
}
