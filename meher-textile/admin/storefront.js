// storefront.js — customer accounts, review approval, contact messages, editable pages, newsletter list. The server enforces who may do what.
const A = "/api/admin";
let pages = [];
const LOADERS = { customers: loadCustomers, reviews: loadReviews, messages: loadMessages, pages: loadPages, subs: async () => {} };
function open(t) {
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  Object.keys(LOADERS).forEach(k => $("#t-" + k).hidden = k !== t); say(""); LOADERS[t]().catch(err => say(err.message));
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) open(b.dataset.t); };

async function loadCustomers() {
  const { customers } = await api(`${A}/customers?q=${encodeURIComponent($("#c-q").value)}`);
  table("#cTable", ["Name", "Email", "Phone", "Verified", "Orders", "Joined", "Status", ""], customers.map(c => [esc(c.name), esc(c.email), esc(c.phone || ""), (c.email_verified ? "email " : "") + (c.phone_verified ? "phone" : ""), c.orders, esc(day(c.created_at)),
    c.is_active ? "Active" : "Deactivated", `<button data-id="${c.id}" data-on="${c.is_active ? 0 : 1}">${c.is_active ? "Deactivate" : "Activate"}</button>`]));
}
$("#cForm").onsubmit = run(loadCustomers);
$("#cTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.on === "0" && !confirm("Deactivate this customer? They are signed out immediately.")) return; await api(`${A}/customers/${b.dataset.id}/active`, "PATCH", { active: b.dataset.on === "1" }); loadCustomers(); });

async function loadReviews() {
  const { reviews } = await api(`${A}/reviews?status=${$("#rv-status").value}`);
  table("#rvTable", ["Product", "Customer", "Rating", "Review", "Date", ""], reviews.map(r => [esc(r.product), esc(r.customer), "★".repeat(r.rating), esc(r.body || ""), esc(day(r.created_at)),
    (r.is_approved ? `<button data-id="${r.id}" data-ok="0">Hide</button>` : `<button data-id="${r.id}" data-ok="1">Approve</button>`) + ` <button data-id="${r.id}" data-del="1">Delete</button>`]));
}
$("#rv-status").onchange = run(loadReviews);
$("#rvTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.del) { if (!confirm("Delete this review for good?")) return; await api(`${A}/reviews/${b.dataset.id}`, "DELETE"); } else await api(`${A}/reviews/${b.dataset.id}`, "PATCH", { approved: b.dataset.ok === "1" });
  loadReviews();
});

async function loadMessages() {
  const { messages } = await api(A + "/contact-messages");
  table("#mTable", ["From", "Contact", "Message", "Date", "Status", ""], messages.map(m => [esc(m.name), esc(m.email + (m.phone ? " / " + m.phone : "")), esc(m.message), esc(day(m.created_at)), esc(m.status), m.status === "new" ? `<button data-id="${m.id}">Mark done</button>` : ""]));
}
$("#mTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return; await api(`${A}/contact-messages/${b.dataset.id}`, "PATCH", {}); loadMessages(); });

async function loadPages() {
  pages = (await api(A + "/pages")).pages; $("#pg-pick").innerHTML = opts(pages, "slug", p => `${p.title} (${p.slug})`); fillPage();
}
function fillPage() { const p = pages.find(x => x.slug === $("#pg-pick").value); if (p) { $("#pg-title").value = p.title; $("#pg-body").value = p.body; } }
$("#pg-pick").onchange = fillPage;
$("#pgForm").onsubmit = run(async () => { await api(`${A}/pages/${$("#pg-pick").value}`, "PUT", { title: $("#pg-title").value, body: $("#pg-body").value }); say("Page saved", true); loadPages(); });
$("#subCsv").onclick = run(async () => {                                      // download through fetch so the sign-in cookie is sent
  const r = await fetch(CONFIG.apiBase + `${A}/reports/subscribers/csv`, { credentials: "include", headers: { "X-MT-CSRF": "1" } }); if (!r.ok) throw new Error("Download failed");
  const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = "subscribers.csv"; a.click(); URL.revokeObjectURL(a.href);
});
(async () => {
  if (CONFIG.apiBase === null) return say("Backend not connected: set CONFIG.apiBase in js/config.js");
  try { const me = await api("/api/auth/staff/me"); if (me.role !== "super_admin") document.querySelectorAll(".su").forEach(b => b.hidden = true); } catch (e) { return say("Please sign in on the dashboard first."); }
  open("customers");
})();
