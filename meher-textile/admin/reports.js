// reports.js — charts, report tables, CSV downloads, finance statement, expenses and the audit log. The server decides what each person may see.
const A = "/api/admin";
let me = null, auditPage = 1;
const iso = d => d.toISOString().slice(0, 10), today = iso(new Date());
$("#from").value = iso(new Date(Date.now() - 29 * 864e5)); $("#to").value = today; $("#f-date").value = today; $("#e-date").value = today;
const qs = (extra = {}) => new URLSearchParams({ from: $("#from").value, to: $("#to").value, ...extra }).toString();
const LOADERS = { charts: loadCharts, reports: loadReportList, finance: showFinance, expenses: loadExpenses, audit: loadAudit };
function open(t) {
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  Object.keys(LOADERS).forEach(k => $("#t-" + k).hidden = k !== t); say(""); LOADERS[t]().catch(err => say(err.message));
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) open(b.dataset.t); };
$("#range").onsubmit = run(async () => { const t = document.querySelector(".tabs .on").dataset.t; if (t === "reports") return showReport(); open(t); });
// Download through fetch so the sign-in cookie is sent, then save the file in the browser
async function download(path, filename) {
  const r = await fetch(CONFIG.apiBase + path, { credentials: "include", headers: { "X-MT-CSRF": "1" } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Download failed");
  const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = filename; a.click(); URL.revokeObjectURL(a.href);
}
const get = (name, extra) => api(`${A}/reports/${name}?${qs(extra)}`).then(r => r.rows);

// ---------- charts (each one is independent: a chart you may not see just says so) ----------
const CHARTS = [
  ["Daily sales", async () => { const r = await get("sales", { group: "day" }); return { labels: r.map(x => x.period.slice(5)), series: [{ name: "Sales", values: r.map(x => x.gross) }], type: "line", money: true }; }],
  ["Monthly sales (last 12 months)", async () => { const from = iso(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 11, 1)));
    const r = (await api(`${A}/reports/sales?from=${from}&to=${today}&group=month`)).rows; return { labels: r.map(x => x.period), series: [{ name: "Sales", values: r.map(x => x.gross) }], money: true }; }],
  ["Revenue trend (weekly, after refunds)", async () => { const r = await get("sales", { group: "week" }); return { labels: r.map(x => x.period), series: [{ name: "Net", values: r.map(x => x.net) }], type: "line", money: true }; }],
  ["Best-selling products (units)", async () => { const r = (await get("products")).slice(0, 8); return { labels: r.map(x => x.product.slice(0, 8)), series: [{ name: "Units", values: r.map(x => x.units) }] }; }],
  ["Category-wise sales", async () => { const r = await get("categories"); return { labels: r.map(x => x.category.slice(0, 8)), series: [{ name: "Revenue", values: r.map(x => x.revenue) }], money: true }; }],
  ["Tailor-wise production", async () => { const r = await get("production"); return { labels: r.map(x => x.tailor.slice(0, 8)), series: [{ name: "Accepted", values: r.map(x => x.accepted) }, { name: "Rejected", values: r.map(x => x.rejected) }] }; }],
  ["Merchant purchase trend (monthly)", async () => { const r = await get("purchases", { group: "month" }); return { labels: r.map(x => x.period), series: [{ name: "Purchases", values: r.map(x => x.amount) }], money: true }; }],
  ["Inventory movement (daily)", async () => { const r = await get("inventory", { group: "day" }); return { labels: r.map(x => x.period.slice(5)), series: [{ name: "In", values: r.map(x => x.stock_in) }, { name: "Out", values: r.map(x => x.stock_out) }] }; }],
  ["Expenses and payments (money out)", async () => { const s = (await api(`${A}/finance/summary?${qs()}`)).summary, e = Object.entries(s.expenses);
    return { labels: ["Merchants", "Tailors", "Salaries", ...e.map(x => x[0].slice(0, 8))], series: [{ name: "Paid", values: [s.merchantPaid, s.tailorPaid, s.salaryPaid, ...e.map(x => x[1])] }], money: true }; }]
];
async function loadCharts() {
  $("#grid").innerHTML = CHARTS.map((c, i) => `<div class="chartbox"><h3>${esc(c[0])}</h3><div id="ch${i}"><p class="msg ok">Loading...</p></div></div>`).join("");
  CHARTS.forEach(async (c, i) => { try { chart($("#ch" + i), await c[1]()); } catch (e) { $("#ch" + i).innerHTML = `<p class="msg">${esc(e.message)}</p>`; } });
}

// ---------- report tables and CSV ----------
async function loadReportList() { const { reports } = await api(A + "/reports"); $("#r-name").innerHTML = opts(reports, "name", "title"); }
const fmt = (k, v) => v === null || v === undefined ? "" : /amount|gross|net|revenue|value|discount|delivery|gst|refund|cost|total|purchased|outstanding/i.test(k) && typeof v === "number" ? money(v) : esc(typeof v === "object" ? JSON.stringify(v) : v);
async function showReport() {
  const rows = await get($("#r-name").value, { group: $("#r-group").value }); if (!rows.length) { $("#rTable").innerHTML = ""; return say("No rows in this range."); }
  const cols = Object.keys(rows[0]); table("#rTable", cols.map(c => esc(c.replace(/_/g, " "))), rows.map(r => cols.map(c => fmt(c, r[c]))));
}
$("#r-show").onclick = run(showReport);
$("#r-csv").onclick = run(() => download(`${A}/reports/${$("#r-name").value}/csv?${qs({ group: $("#r-group").value })}`, `${$("#r-name").value}.csv`));

// ---------- finance (Super Admin) ----------
const fq = () => new URLSearchParams({ period: $("#f-period").value, date: $("#f-date").value }).toString();
async function showFinance() {
  const r = await api(`${A}/finance/summary?${fq()}`);
  say(`Period: ${r.from} to ${r.to}`, true); table("#fTable", ["Item", "Amount", "Note"], r.lines.map(l => [esc(l.label), money(l.amount), esc(l.note)]));
}
$("#f-show").onclick = run(showFinance);
$("#f-csv").onclick = run(() => download(`${A}/reports/finance/csv?${fq()}`, "finance.csv"));
$("#f-gst").onclick = run(() => download(`${A}/reports/gst/csv?${fq()}`, "gst-summary.csv"));

// ---------- expenses ----------
async function loadExpenses() {
  const r = await api(`${A}/finance/expenses?${qs()}`); $("#e-cat").innerHTML = r.categories.map(c => `<option value="${c}">${esc(c.replace(/_/g, " "))}</option>`).join("");
  table("#eTable", ["Date", "Category", "Description", "Amount", ""], r.expenses.map(x => [esc(day(x.date)), esc(x.category.replace(/_/g, " ")), esc(x.description || ""), money(x.amount), `<button data-id="${x.id}">Delete</button>`]));
}
$("#eTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b || !confirm("Delete this expense? The deletion stays in the audit log.")) return; await api(`${A}/finance/expenses/${b.dataset.id}`, "DELETE"); loadExpenses(); });
$("#expForm").onsubmit = run(async () => { await api(A + "/finance/expenses", "POST", { category: $("#e-cat").value, amount: Number($("#e-amt").value), spent_on: $("#e-date").value, description: $("#e-desc").value }); $("#e-amt").value = $("#e-desc").value = ""; say("Expense added", true); loadExpenses(); });

// ---------- audit log (Super Admin) ----------
const aq = () => qs({ action: $("#a-action").value, actor_type: $("#a-type").value, page: auditPage });
async function loadAudit() {
  const rows = await get("audit", { action: $("#a-action").value, actor_type: $("#a-type").value, page: auditPage }); $("#a-page").textContent = "Page " + auditPage;
  table("#aTable", ["When", "Who", "Action", "Item", "From", "Details"], rows.map(r => [esc(String(r.time).replace("T", " ").slice(0, 19)), esc((r.actor || "") + " (" + r.actor_type + ")"), esc(r.action), esc((r.entity || "") + (r.entity_id ? " #" + r.entity_id : "")), esc(r.ip || ""), esc(r.meta ? JSON.stringify(r.meta) : "")]));
}
$("#a-show").onclick = run(() => { auditPage = 1; return loadAudit(); });
$("#a-next").onclick = run(() => { auditPage++; return loadAudit(); }); $("#a-prev").onclick = run(() => { if (auditPage > 1) auditPage--; return loadAudit(); });
$("#a-csv").onclick = run(() => download(`${A}/reports/audit/csv?${aq()}`, "audit-log.csv"));

(async () => {
  if (CONFIG.apiBase === null) return say("Backend not connected: set CONFIG.apiBase in js/config.js");
  try { me = await api("/api/auth/staff/me"); } catch (e) { return say("Please sign in on the dashboard first."); }
  if (me.role !== "super_admin") document.querySelectorAll(".su").forEach(b => b.hidden = true);      // the server enforces this too; hiding is only for tidiness
  open("charts");
})();
