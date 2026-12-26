// account.js — customer sign-in, registration (email + mobile OTP), and password reset.
const $ = s => document.querySelector(s);
const STEPS = { login: "Sign in", register: "Create account", verify: "Verify your account", forgot: "Forgot password", reset: "Reset password", in: "Your account" };
let pending = {};                                   // email/phone remembered between steps (memory only)

function go(step, note) {                           // show one form, hide the rest
  Object.keys(STEPS).forEach(k => $("#f-" + k).hidden = k !== step);
  $("#title").textContent = STEPS[step]; $("#msg").textContent = ""; $("#hint").textContent = note || "";
}
// Wrap a handler: stop the page reload, show any error under the form
const on = (id, fn) => $(id).addEventListener("submit", async e => { e.preventDefault(); try { await fn(); } catch (err) { $("#msg").textContent = err.message; } });
document.addEventListener("click", e => { const a = e.target.closest("[data-go]"); if (a) { e.preventDefault(); go(a.dataset.go); } });
const demoNote = r => r.mock ? "Demo mode: no message is sent. The code is 123456." : "";

on("#f-login", async () => { await api("/api/auth/customer/login", "POST", { email: $("#l-email").value, password: $("#l-pass").value }); await showAccount(); });
on("#f-register", async () => {
  pending = { email: $("#r-email").value.trim().toLowerCase(), phone: $("#r-phone").value.trim() };
  const r = await api("/api/auth/customer/register", "POST", { name: $("#r-name").value, email: pending.email, phone: pending.phone,
    password: $("#r-pass").value, marketingConsent: $("#r-consent").checked, referralCode: $("#r-ref").value.trim() });
  go("verify", demoNote(r));
});
on("#f-verify", async () => {
  if ($("#v-email").value) await api("/api/auth/customer/verify", "POST", { target: pending.email, code: $("#v-email").value });
  if ($("#v-phone").value) await api("/api/auth/customer/verify", "POST", { target: pending.phone, code: $("#v-phone").value });
  go("login", "Verified. You can sign in now.");
});
on("#f-forgot", async () => { pending.email = $("#fg-email").value.trim().toLowerCase(); const r = await api("/api/auth/customer/forgot", "POST", { email: pending.email }); go("reset", demoNote(r)); });
on("#f-reset", async () => {
  await api("/api/auth/customer/reset", "POST", { email: pending.email, code: $("#rs-code").value, newPassword: $("#rs-pass").value });
  go("login", "Password changed. Sign in with the new password.");
});
async function showAccount() { await api("/api/auth/customer/me"); location.href = "me.html"; }   // signed in: go to the account area
$("#logout").onclick = async () => { await api("/api/auth/logout/customer", "POST"); go("login"); };

if (CONFIG.apiBase === null) $("#msg").textContent = "Backend not connected: set CONFIG.apiBase in js/config.js";
else showAccount().catch(() => {});                 // already signed in? skip the form
// A shared link like account.html?ref=RXXXXXXX opens the sign-up form with the code filled in
const refParam = new URLSearchParams(location.search).get("ref"); if (refParam) { $("#r-ref").value = refParam; go("register"); }
