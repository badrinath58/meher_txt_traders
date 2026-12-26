// info.js — shows one editable page (about, shipping, returns, privacy, terms, faq, size-guide) or the contact form.
// The text is written by the Super Admin in the admin panel. We show it as plain text, so nothing in it can run as code.
const PAGES = ["about", "shipping", "returns", "privacy", "terms", "faq", "size-guide", "contact"];
const slug = new URLSearchParams(location.search).get("page") || "about";
const show = (title, text) => { $("#title").textContent = title; document.title = title + " — Meher Textile Traders"; $("#body").replaceChildren(...text.split(/\n\s*\n/).map(t => Object.assign(document.createElement("p"), { textContent: t }))); };
async function load() {
  if (!PAGES.includes(slug)) return $("#msg").textContent = "Page not found.";
  if (CONFIG.apiBase === null) return $("#msg").textContent = "Information pages need the backend connected. Set CONFIG.apiBase in js/config.js";
  const pol = await api("/api/policies");
  if (slug === "contact") {
    show("Contact us", `${pol.business.name || "Meher Textile Traders"}\n\n${pol.business.address || "Send us a message below and we will reply by email."}`);
    $("#contactForm").hidden = false; return;
  }
  const p = await api("/api/pages/" + slug);
  let text = p.body;
  if (slug === "returns") text += `\n\nReturn window: ${pol.returnWindowDays} days after delivery.\n\n${pol.returnPolicy}\n\nMade-to-measure items: ${pol.mtmPolicy}`;     // the same rules the shopper sees at checkout
  show(p.title, text);
}
$("#contactForm").onsubmit = async e => {
  e.preventDefault();
  try { await api("/api/contact", "POST", { name: $("#c-name").value, email: $("#c-email").value, phone: $("#c-phone").value, message: $("#c-msg").value, website: $("#c-web").value }); e.target.reset(); $("#msg").className = "msg ok"; $("#msg").textContent = "Thank you! We have your message and will reply by email."; }
  catch (err) { $("#msg").className = "msg"; $("#msg").textContent = err.message; }
};
load().catch(e => { $("#msg").textContent = e.message; });
