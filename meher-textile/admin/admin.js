// admin.js — staff sign-in, dashboard cards, and manager management (Super Admin only).
const $ = s => document.querySelector(s);
const money = n => "₹" + Number(n).toLocaleString("en-IN");
// label, key, format. Money cards are shown with ₹.
const CARDS = [["Total sales", "totalSales", 1], ["Today's sales", "todaySales", 1], ["Monthly revenue", "monthRevenue", 1], ["Total orders", "totalOrders"],
  ["Pending orders", "pendingOrders"], ["Completed orders", "completedOrders"], ["Cancelled orders", "cancelledOrders"], ["Customers", "customers"],
  ["Active employees", "activeEmployees"], ["Active tailors", "activeTailors"], ["Pending tailoring work", "pendingTailoringWork"],
  ["Merchant purchases", "merchantPurchases", 1], ["Merchant outstanding", "merchantOutstanding", 1], ["Tailor wages pending", "tailorOutstanding", 1],
  ["Raw material items", "rawMaterialItems"], ["Finished garments in stock", "finishedGarmentStock"], ["Low-stock variants", "lowStockVariants"]];

async function showDashboard() {
  const me = await api("/api/auth/staff/me");            // throws (401) if not signed in
  $("#loginView").hidden = true; $("#dashView").hidden = false;
  setupSecurity(me.twofa);
  $("#who").textContent = `${me.name} (${me.role === "super_admin" ? "Super Admin" : "Manager"})`;
  try {                                                  // a manager without reports.view gets a clear message, not a blank page
    const d = await api("/api/admin/dashboard");
    $("#cards").innerHTML = CARDS.map(([label, key, isMoney]) => `<div class="stat"><small>${label}</small><b>${isMoney ? money(d[key]) : d[key]}</b></div>`).join("");
  } catch (e) { $("#dashMsg").textContent = e.message; }
  try {                                                  // alerts: only the ones this person is allowed to see (the server decides)
    const { alerts } = await api("/api/admin/alerts");
    $("#alerts").innerHTML = alerts.length ? "<h2>Needs attention</h2>" + alerts.map(x => `<p class="msg${x.level === "info" ? " ok" : ""}"><a href="${x.link}">${esc(x.text)}</a></p>`).join("") : "";
  } catch (e) { /* alerts are optional */ }
  if (me.role === "super_admin") { $("#mgrSection").hidden = false; loadManagers(); }   // the server also enforces this
}
async function loadManagers() {
  const { managers } = await api("/api/admin/managers");
  $("#mgrTable").innerHTML = "<tr><th>Name</th><th>Email</th><th>Status</th><th></th></tr>" + managers.map(m =>
    `<tr><td>${esc(m.name)}</td><td>${esc(m.email)}</td><td>${m.is_active ? "Active" : "Deactivated"}</td>
     <td><button data-id="${m.id}" data-active="${m.is_active ? 0 : 1}">${m.is_active ? "Deactivate" : "Activate"}</button> <button data-reset="${m.id}">Reset 2FA</button></td></tr>`).join("");
}
// Escape text before putting it in HTML (XSS protection)
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let challenge = null;                                          // proves "the password was right" while we wait for the 2FA code
$("#loginForm").onsubmit = async e => {
  e.preventDefault(); $("#loginMsg").textContent = "";
  try {
    const r = await api("/api/auth/staff/login", "POST", { email: $("#email").value, password: $("#password").value }); $("#password").value = "";
    if (r.needs_2fa) { challenge = r.challenge; $("#loginForm").hidden = true; $("#twoForm").hidden = false; $("#twoCode").focus(); return; }
    await showDashboard();
  } catch (err) { $("#loginMsg").textContent = err.message; }
};
$("#twoForm").onsubmit = async e => {
  e.preventDefault(); $("#loginMsg").textContent = "";
  try { await api("/api/auth/staff/2fa", "POST", { challenge, code: $("#twoCode").value.trim() }); $("#twoCode").value = ""; await showDashboard(); }
  catch (err) { $("#loginMsg").textContent = err.message; if (/sign in again/i.test(err.message)) { $("#twoForm").hidden = true; $("#loginForm").hidden = false; } }
};
// Turn two-factor sign-in on or off from the dashboard
function setupSecurity(on) {
  $("#secLine").textContent = on ? "Two-factor sign-in is ON for your account." : "Two-factor sign-in is OFF. Turn it on: a stolen password alone will then not be enough to sign in.";
  $("#secBtn").textContent = on ? "Turn off" : "Set up with an authenticator app"; $("#secBox").innerHTML = "";
  $("#secBtn").onclick = async () => {
    try {
      if (on) {
        const password = prompt("Your password:"), code = prompt("Current 6-digit code from your app:"); if (!password || !code) return;
        await api("/api/auth/staff/2fa/disable", "POST", { password, code }); return setupSecurity(false);
      }
      const s = await api("/api/auth/staff/2fa/setup", "POST", {});
      $("#secBox").innerHTML = `<p>1. In your authenticator app (Google Authenticator, Microsoft Authenticator, Authy...) choose "add account" then "enter a setup key" and type this key:</p><p><b style="word-break:break-all">${esc(s.secret)}</b></p>
        <p>2. Type the 6-digit code the app shows:</p><form id="enForm" class="mgrform"><input id="enCode" inputmode="numeric" placeholder="6-digit code" required><button class="btn">Turn on</button></form>`;
      $("#enForm").onsubmit = async ev => {
        ev.preventDefault();
        try { const r = await api("/api/auth/staff/2fa/enable", "POST", { code: $("#enCode").value.trim() });
          $("#secBox").innerHTML = `<p class="msg ok"><b>Two-factor sign-in is on.</b> Save these one-time recovery codes somewhere safe (a password manager or paper). They are shown ONLY NOW. Each works once if you lose your phone.</p><pre>${r.recovery_codes.map(esc).join("\n")}</pre>`;
          $("#secLine").textContent = "Two-factor sign-in is ON for your account."; $("#secBtn").hidden = true; }
        catch (err) { $("#secLine").textContent = err.message; }
      };
    } catch (err) { $("#secLine").textContent = err.message; }
  };
}
$("#logout").onclick = async () => { await api("/api/auth/logout/staff", "POST"); location.reload(); };
$("#mgrForm").onsubmit = async e => {
  e.preventDefault(); const m = $("#mgrMsg"); m.className = "msg";
  try { await api("/api/admin/managers", "POST", { name: $("#mName").value, email: $("#mEmail").value, password: $("#mPass").value });
    e.target.reset(); m.className = "msg ok"; m.textContent = "Manager added"; loadManagers(); }
  catch (err) { m.textContent = err.message; }
};
$("#mgrTable").onclick = async e => {
  const b = e.target.closest("button"); if (!b) return;
  try {
    if (b.dataset.reset) { if (!confirm("Switch off this manager's two-factor sign-in? Do this only if they lost their phone.")) return; await api(`/api/admin/managers/${b.dataset.reset}/reset-2fa`, "POST", {}); $("#mgrMsg").className = "msg ok"; $("#mgrMsg").textContent = "Two-factor sign-in reset."; return; }
    await api(`/api/admin/managers/${b.dataset.id}/active`, "PATCH", { active: b.dataset.active === "1" }); loadManagers(); }
  catch (err) { $("#mgrMsg").textContent = err.message; }
};
// If a valid session cookie exists, skip the sign-in card
if (CONFIG.apiBase !== null) showDashboard().catch(() => {}); else $("#loginMsg").textContent = "Backend not connected: set CONFIG.apiBase in js/config.js";
