// auth.js — sessions and route guards. Staff and customers are two SEPARATE systems:
// different cookie, different secret, different tables.
const jwt = require("jsonwebtoken");
const { pool } = require("./db");
const { can } = require("./authz");

const COOKIE = { staff: "mt_staff", customer: "mt_customer" };
const HOURS = { staff: 8, customer: 24 * 7 };
const secret = kind => {
  const s = kind === "staff" ? process.env.STAFF_JWT_SECRET : process.env.CUSTOMER_JWT_SECRET;
  if (!s || s.length < 32) throw new Error(`${kind} JWT secret missing or shorter than 32 characters`);
  return s;
};
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); // sends async errors to the error handler

function setSession(res, kind, id) {
  const token = jwt.sign({ sub: id, kind }, secret(kind), { expiresIn: `${HOURS[kind]}h` });
  res.cookie(COOKIE[kind], token, {
    httpOnly: true,                                           // JavaScript in the page cannot read it (XSS protection)
    secure: process.env.NODE_ENV === "production",            // HTTPS only in production
    sameSite: process.env.COOKIE_SAMESITE || "lax",           // blocks most cross-site request forgery
    maxAge: HOURS[kind] * 3600e3, path: "/"
  });
}
const clearSession = (res, kind) => res.clearCookie(COOKIE[kind], { path: "/" });

// CSRF guard: every state-changing request must carry a custom header. A forged form on another
// site cannot add it, and our CORS settings do not allow other sites to send it.
function csrfGuard(req, res, next) {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && req.get("X-MT-CSRF") !== "1")
    return res.status(403).json({ error: "Missing CSRF header" });
  next();
}
function readToken(req, kind) {
  try { const t = jwt.verify(req.cookies[COOKIE[kind]] || "", secret(kind)); return t.kind === kind ? t : null; }
  catch { return null; }
}

// The user is re-read from the database on EVERY request, so deactivating a manager takes effect immediately.
// After the password is right but BEFORE the 2FA code is checked, the browser gets this 5-minute token (not a session). It proves only "password was OK".
const signChallenge = id => jwt.sign({ sub: id, kind: "staff-2fa" }, secret("staff"), { expiresIn: "5m" });
const readChallenge = tok => { try { const t = jwt.verify(String(tok || ""), secret("staff")); return t.kind === "staff-2fa" ? t.sub : null; } catch { return null; } };
const requireStaff = wrap(async (req, res, next) => {
  const t = readToken(req, "staff");
  if (!t) return res.status(401).json({ error: "Please sign in" });
  const [[u]] = await pool.query(
    "SELECT u.id, u.name, u.email, u.is_active, u.super_flag, u.totp_enabled, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?", [t.sub]);
  if (!u || !u.is_active) return res.status(401).json({ error: "Account disabled or not found" });
  let granted = new Set();
  if (u.role === "manager") {
    const [rows] = await pool.query(
      "SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id WHERE r.name = 'manager'");
    granted = new Set(rows.map(r => r.code));
  }
  req.staff = { ...u, granted };
  next();
});
const requireSuperAdmin = (req, res, next) =>
  req.staff.role === "super_admin" ? next() : res.status(403).json({ error: "Super Admin only" });
const requirePermission = code => (req, res, next) =>
  can(req.staff.role, req.staff.granted, code) ? next() : res.status(403).json({ error: "You do not have permission for this" });

const requireCustomer = wrap(async (req, res, next) => {
  const t = readToken(req, "customer");
  if (!t) return res.status(401).json({ error: "Please sign in" });
  const [[c]] = await pool.query("SELECT id, name, email, phone, email_verified, phone_verified, is_active FROM customers WHERE id = ?", [t.sub]);
  if (!c || !c.is_active) return res.status(401).json({ error: "Account disabled or not found" });
  req.customer = c; // routes later always filter by req.customer.id, so one customer can never read another's data
  next();
});
module.exports = { signChallenge, readChallenge, wrap, setSession, clearSession, csrfGuard, requireStaff, requireSuperAdmin, requirePermission, requireCustomer };
