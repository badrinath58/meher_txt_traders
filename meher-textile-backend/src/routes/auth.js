// routes/auth.js — sign-in for staff and customers.
const express = require("express"), bcrypt = require("bcryptjs"), rateLimit = require("express-rate-limit");
const { pool } = require("../db");
const { wrap, setSession, clearSession, requireStaff, requireCustomer, signChallenge, readChallenge } = require("../auth");
const totp = require("../totp");
const { validCode } = require("../referral");
const { emailOk, phoneOk, passwordProblem, MAX_OTP_ATTEMPTS } = require("../validate");
const { anyMock, newOtp, sendOtp } = require("../notify");
const { logAudit } = require("../audit");
const router = express.Router();

// Stricter limit than the general API limit: stops password / OTP guessing.
router.use(rateLimit({ windowMs: 15 * 60_000, max: 30, standardHeaders: true, legacyHeaders: false }));
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10); // compared when the email is unknown, so timing does not reveal it
// Account lockout: 5 wrong passwords lock the account for 15 minutes. The message is the SAME whether the password was wrong or the account is locked,
// so nobody can use it to find out which emails exist. (MySQL runs the SET parts left to right, so each one sees the new failed_logins value.)
const MSG = "Invalid email or password. After several failed attempts an account is locked for 15 minutes.";
const failLogin = (table, id) => pool.query(`UPDATE ${table} SET failed_logins = failed_logins + 1, locked_until = IF(failed_logins >= 5, DATE_ADD(NOW(), INTERVAL 15 MINUTE), locked_until), failed_logins = IF(failed_logins >= 5, 0, failed_logins) WHERE id = ?`, [id]);   // table name comes from our code only
const clean = s => String(s || "").trim();
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

// ---------- OTP helpers (code is stored as a hash, expires in 10 minutes, max 5 tries) ----------
async function issueOtp(target, purpose, channel) {
  const [[recent]] = await pool.query(
    "SELECT COUNT(*) AS n FROM otp_codes WHERE target = ? AND purpose = ? AND created_at > DATE_SUB(NOW(), INTERVAL 60 SECOND)", [target, purpose]);
  if (recent.n > 0) { const e = new Error("Please wait a minute before asking for another code"); e.status = 429; throw e; }
  const code = newOtp(channel);
  await pool.query("INSERT INTO otp_codes (target, purpose, code_hash, expires_at) VALUES (?,?,?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))",
    [target, purpose, await bcrypt.hash(code, 8)]);
  await sendOtp(channel, target, code);
}
async function checkOtp(target, purpose, code) {
  const [[row]] = await pool.query(
    "SELECT id, code_hash, attempts FROM otp_codes WHERE target = ? AND purpose = ? AND used = 0 AND expires_at > NOW() ORDER BY id DESC LIMIT 1", [target, purpose]);
  if (!row || row.attempts >= MAX_OTP_ATTEMPTS) return false;
  if (!(await bcrypt.compare(clean(code), row.code_hash))) { await pool.query("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", [row.id]); return false; }
  await pool.query("UPDATE otp_codes SET used = 1 WHERE id = ?", [row.id]);
  return true;
}

// ---------- Staff (Super Admin + Managers) ----------
// The last step of a staff sign-in (after the password and, if switched on, the 2FA code)
async function finishStaff(req, res, id) {
  await pool.query("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = NOW() WHERE id = ?", [id]);
  setSession(res, "staff", id); req.staff = { id }; await logAudit(req, "staff.login", "user", id); res.json({ ok: true });
}
router.post("/staff/login", wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  const [[u]] = await pool.query("SELECT id, password_hash, is_active, totp_enabled, (locked_until IS NOT NULL AND locked_until > NOW()) AS locked FROM users WHERE email = ?", [email]);
  const ok = await bcrypt.compare(String(req.body.password || ""), u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok || !u.is_active || u.locked) { if (u && !u.locked && !ok) await failLogin("users", u.id); return bad(res, MSG, 401); }   // same message for every failure
  if (u.totp_enabled) return res.json({ needs_2fa: true, challenge: signChallenge(u.id) });    // password right: no session yet, the code comes next
  await finishStaff(req, res, u.id);
}));
// Step 2: the 6-digit code from the authenticator app, or one of the one-time recovery codes. Wrong codes count toward the same lockout.
router.post("/staff/2fa", wrap(async (req, res) => {
  const id = readChallenge(req.body.challenge); if (!id) return bad(res, "Please sign in again", 401);
  const [[u]] = await pool.query("SELECT id, totp_secret, totp_last_step, recovery_codes, is_active, (locked_until IS NOT NULL AND locked_until > NOW()) AS locked FROM users WHERE id = ? AND totp_enabled = 1", [id]);
  if (!u || !u.is_active || u.locked) return bad(res, "That code is not correct", 401);
  const code = clean(req.body.code), step = totp.verifyTotp(totp.decryptSecret(u.totp_secret, process.env.TOTP_ENC_KEY), code, Date.now(), 1, u.totp_last_step);
  if (step !== null) { await pool.query("UPDATE users SET totp_last_step = ? WHERE id = ?", [step, u.id]); return finishStaff(req, res, u.id); }
  const codes = typeof u.recovery_codes === "string" ? JSON.parse(u.recovery_codes || "[]") : (u.recovery_codes || []);
  for (let i = 0; i < codes.length; i++) if (await bcrypt.compare(code.toLowerCase(), codes[i])) {            // a recovery code works ONCE
    codes.splice(i, 1); await pool.query("UPDATE users SET recovery_codes = ? WHERE id = ?", [JSON.stringify(codes), u.id]); return finishStaff(req, res, u.id);
  }
  await failLogin("users", u.id); return bad(res, "That code is not correct", 401);
}));
// Turning it on: set-up gives a secret to type into the authenticator app; enable proves it works and shows the recovery codes ONCE.
router.post("/staff/2fa/setup", requireStaff, wrap(async (req, res) => {
  if (!totp.keyOk(process.env.TOTP_ENC_KEY)) return bad(res, "Two-factor sign-in is not configured on the server (TOTP_ENC_KEY)", 501);
  if (req.staff.totp_enabled) return bad(res, "Two-factor sign-in is already on", 409);
  const secret = totp.newSecret();
  await pool.query("UPDATE users SET totp_secret = ?, totp_last_step = NULL WHERE id = ?", [totp.encryptSecret(secret, process.env.TOTP_ENC_KEY), req.staff.id]);
  res.json({ secret, otpauth_url: totp.otpauthUrl(secret, req.staff.email) });
}));
router.post("/staff/2fa/enable", requireStaff, wrap(async (req, res) => {
  const [[u]] = await pool.query("SELECT totp_secret, totp_enabled FROM users WHERE id = ?", [req.staff.id]);
  if (!u.totp_secret || u.totp_enabled) return bad(res, "Start the set-up first", 409);
  const step = totp.verifyTotp(totp.decryptSecret(u.totp_secret, process.env.TOTP_ENC_KEY), clean(req.body.code), Date.now(), 1, null); if (step === null) return bad(res, "That code is not correct. Check the key and your phone's clock.", 400);
  const codes = totp.newRecoveryCodes(), hashes = await Promise.all(codes.map(c => bcrypt.hash(c, 10)));
  await pool.query("UPDATE users SET totp_enabled = 1, totp_last_step = ?, recovery_codes = ? WHERE id = ?", [step, JSON.stringify(hashes), req.staff.id]);
  await logAudit(req, "staff.2fa.enable", "user", req.staff.id); res.json({ ok: true, recovery_codes: codes });
}));
router.post("/staff/2fa/disable", requireStaff, wrap(async (req, res) => {              // needs the password AND a current code, so a borrowed open session cannot switch it off
  const [[u]] = await pool.query("SELECT password_hash, totp_secret, totp_enabled, totp_last_step FROM users WHERE id = ?", [req.staff.id]);
  if (!u.totp_enabled) return bad(res, "Two-factor sign-in is not on", 409);
  const okPw = await bcrypt.compare(String(req.body.password || ""), u.password_hash), step = totp.verifyTotp(totp.decryptSecret(u.totp_secret, process.env.TOTP_ENC_KEY), clean(req.body.code), Date.now(), 1, u.totp_last_step);
  if (!okPw || step === null) return bad(res, "Password or code is not correct", 400);
  await pool.query("UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = NULL, totp_last_step = NULL WHERE id = ?", [req.staff.id]);
  await logAudit(req, "staff.2fa.disable", "user", req.staff.id); res.json({ ok: true });
}));
router.get("/staff/me", requireStaff, (req, res) =>
  res.json({ name: req.staff.name, email: req.staff.email, role: req.staff.role, twofa: !!req.staff.totp_enabled, permissions: [...req.staff.granted] }));

// ---------- Customers ----------
router.post("/customer/register", wrap(async (req, res) => {
  const name = clean(req.body.name), email = clean(req.body.email).toLowerCase(), phone = clean(req.body.phone);
  if (name.length < 2) return bad(res, "Enter your name");
  if (!emailOk(email)) return bad(res, "Enter a valid email address");
  if (!phoneOk(phone)) return bad(res, "Enter a valid 10-digit mobile number");
  const pwProblem = passwordProblem(req.body.password); if (pwProblem) return bad(res, pwProblem);
  let referrer = null; const rc = clean(req.body.referralCode).toUpperCase();                      // optional: a friend's referral code
  if (rc) { const [[r]] = validCode(rc) ? await pool.query("SELECT id FROM customers WHERE referral_code = ?", [rc]) : [[null]]; if (!r) return bad(res, "Referral code not found"); referrer = r.id; }
  try {
    await pool.query("INSERT INTO customers (name, email, phone, password_hash, consent_marketing, referred_by) VALUES (?,?,?,?,?,?)",
      [name, email, phone, await bcrypt.hash(req.body.password, 12), req.body.marketingConsent ? 1 : 0, referrer]);
  } catch (e) { if (e.code === "ER_DUP_ENTRY") return bad(res, "An account with this email or mobile already exists", 409); throw e; }
  await issueOtp(email, "verify", "email"); await issueOtp(phone, "verify", "sms");
  res.status(201).json({ message: "Account created. Enter the codes sent to your email and mobile.", mock: anyMock() });
}));
router.post("/customer/verify", wrap(async (req, res) => {
  const target = clean(req.body.target).toLowerCase();
  if (!(await checkOtp(target, "verify", req.body.code))) return bad(res, "Invalid or expired code");
  const col = emailOk(target) ? "email" : "phone";                     // column name is chosen by our code, never by the user
  await pool.query(`UPDATE customers SET ${col}_verified = 1 WHERE ${col} = ?`, [target]);
  res.json({ ok: true });
}));
router.post("/customer/resend", wrap(async (req, res) => {
  const target = clean(req.body.target).toLowerCase();
  const [[c]] = await pool.query("SELECT id FROM customers WHERE email = ? OR phone = ?", [target, target]);
  if (c) await issueOtp(target, "verify", emailOk(target) ? "email" : "sms");
  res.json({ message: "If the account exists, a new code was sent." });  // same answer either way
}));
router.post("/customer/login", wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  const [[c]] = await pool.query("SELECT id, password_hash, is_active, email_verified, (locked_until IS NOT NULL AND locked_until > NOW()) AS locked FROM customers WHERE email = ?", [email]);
  const ok = await bcrypt.compare(String(req.body.password || ""), c ? c.password_hash : DUMMY_HASH);
  if (!c || !ok || !c.is_active || c.locked) { if (c && !c.locked && !ok) await failLogin("customers", c.id); return bad(res, MSG, 401); }
  await pool.query("UPDATE customers SET failed_logins = 0, locked_until = NULL WHERE id = ?", [c.id]);
  if (!c.email_verified) return bad(res, "Please verify your email first", 403);
  setSession(res, "customer", c.id); res.json({ ok: true });
}));
router.get("/customer/me", requireCustomer, (req, res) => res.json(req.customer));
router.post("/customer/forgot", wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  const [[c]] = await pool.query("SELECT id FROM customers WHERE email = ?", [email]);
  if (c) { try { await issueOtp(email, "reset", "email"); } catch (e) { if (e.status !== 429) throw e; } }
  res.json({ message: "If this email is registered, a reset code was sent.", mock: anyMock() });
}));
router.post("/customer/reset", wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  const pwProblem = passwordProblem(req.body.newPassword); if (pwProblem) return bad(res, pwProblem);
  if (!(await checkOtp(email, "reset", req.body.code))) return bad(res, "Invalid or expired code");
  await pool.query("UPDATE customers SET password_hash = ? WHERE email = ?", [await bcrypt.hash(req.body.newPassword, 12), email]);
  res.json({ ok: true });
}));

router.post("/logout/:kind", (req, res) => {                           // kind is "staff" or "customer"
  if (!["staff", "customer"].includes(req.params.kind)) return bad(res, "Unknown session");
  clearSession(res, req.params.kind); res.json({ ok: true });
});
module.exports = router;
module.exports.issueOtp = issueOtp;   // reused by the profile route when a customer changes email or mobile
