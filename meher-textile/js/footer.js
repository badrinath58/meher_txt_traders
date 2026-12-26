// footer.js — the same footer on every shop page: business details, information links and the newsletter form.
(async function () {
  const f = document.getElementById("siteFooter"); if (!f) return;
  let biz = { name: "Meher Textile Traders", address: "" };
  if (CONFIG.apiBase !== null) { try { const p = await api("/api/policies"); if (p.business.name) biz = p.business; } catch (e) { /* the footer still works without it */ } }
  const links = [["about", "About us"], ["size-guide", "Size guide"], ["shipping", "Shipping"], ["returns", "Returns and refunds"], ["faq", "FAQ"], ["privacy", "Privacy"], ["terms", "Terms"], ["contact", "Contact us"]];
  f.innerHTML = `<div class="wrap cols"><div><b>${escH(biz.name)}</b><br><span class="pre">${escH(biz.address)}</span></div>
    <div class="flinks">${links.map(([k, t]) => `<a href="info.html?page=${k}">${t}</a>`).join("")}</div>
    <form class="news" id="newsForm"><input type="email" required placeholder="Email for offers" aria-label="Email"><button class="btn">Subscribe</button><small>By subscribing you agree to receive offers. Unsubscribe any time.</small></form></div>`;
  $("#newsForm").onsubmit = async e => {
    e.preventDefault(); if (CONFIG.apiBase === null) return toast("Newsletter needs the backend connected");
    try { await api("/api/newsletter", "POST", { email: e.target.querySelector("input").value }); e.target.reset(); toast("Thank you for subscribing"); } catch (err) { toast(err.message); }
  };
})();
