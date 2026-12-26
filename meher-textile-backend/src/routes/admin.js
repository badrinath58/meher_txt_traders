// routes/admin.js — staff-only APIs. requireStaff runs first on every route here.
const express = require("express"), bcrypt = require("bcryptjs");
const { pool, withTransaction } = require("../db");
const { wrap, requireStaff, requireSuperAdmin, requirePermission } = require("../auth");
const { canManageStaff } = require("../authz");
const { emailOk, passwordProblem } = require("../validate");
const { logAudit } = require("../audit");
const U = require("../reportutil");
const TZM = U.tzMinutes(process.env.REPORT_TZ || "+05:30"), LOC = c => U.localTs(c, TZM);   // the shop's calendar, not the server's
const router = express.Router();
router.use(requireStaff);

const val = async sql => Object.values((await pool.query(sql))[0][0])[0];   // run a query that returns one number

// Dashboard cards (money cards = paid orders only)
router.get("/dashboard", requirePermission("reports.view"), wrap(async (req, res) => {
  const [totalSales, todaySales, monthRevenue, customers, employees, tailors, pendingWork, purchases, outstanding, tailorDue, rawItems, garments, low] = await Promise.all([
    val("SELECT COALESCE(SUM(total),0) FROM orders WHERE payment_status='paid'"),
    val(`SELECT COALESCE(SUM(total),0) FROM orders WHERE payment_status='paid' AND DATE(${LOC('created_at')}) = DATE(${LOC('NOW()')})`),
    val(`SELECT COALESCE(SUM(total),0) FROM orders WHERE payment_status='paid' AND DATE_FORMAT(${LOC('created_at')}, '%Y-%m') = DATE_FORMAT(${LOC('NOW()')}, '%Y-%m')`),
    val("SELECT COUNT(*) FROM customers WHERE is_active=1"),
    val("SELECT COUNT(*) FROM employees WHERE is_active=1"),
    val("SELECT COUNT(*) FROM tailors WHERE is_active=1"),
    val("SELECT COUNT(*) FROM tailor_assignments WHERE status NOT IN ('completed','ready_for_dispatch')"),
    val("SELECT COALESCE(SUM(total_amount),0) FROM merchant_purchases"),
    val("SELECT (SELECT COALESCE(SUM(total_amount),0) FROM merchant_purchases) - (SELECT COALESCE(SUM(amount),0) FROM merchant_payments)"),
    val("SELECT COALESCE(SUM(amount),0) FROM tailor_payments WHERE kind='wage' AND status<>'paid'"),
    val("SELECT COUNT(*) FROM raw_materials"),
    val("SELECT COALESCE(SUM(quantity),0) FROM inventory"),
    val("SELECT COUNT(*) FROM inventory WHERE quantity - reserved_qty <= reorder_level")
  ]);
  const [byStatus] = await pool.query("SELECT status, COUNT(*) AS n FROM orders GROUP BY status");
  const n = s => byStatus.filter(r => s.includes(r.status)).reduce((a, r) => a + r.n, 0);
  res.json({ totalSales, todaySales, monthRevenue, totalOrders: n(byStatus.map(r => r.status)),
    pendingOrders: n(["placed", "payment_confirmed", "processing", "packing", "dispatched", "in_transit", "out_for_delivery"]),
    completedOrders: n(["delivered"]), cancelledOrders: n(["cancelled"]), customers, activeEmployees: employees, activeTailors: tailors,
    pendingTailoringWork: pendingWork, merchantPurchases: purchases, merchantOutstanding: outstanding, tailorOutstanding: tailorDue,
    rawMaterialItems: rawItems, finishedGarmentStock: garments, lowStockVariants: low });
}));

// ---------- Manager accounts: Super Admin only ----------
router.get("/managers", requireSuperAdmin, wrap(async (req, res) => {
  const [rows] = await pool.query(
    "SELECT u.id, u.name, u.email, u.is_active, u.last_login_at FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'manager' ORDER BY u.id DESC");
  res.json({ managers: rows });
}));
router.post("/managers", requireSuperAdmin, wrap(async (req, res) => {
  const name = String(req.body.name || "").trim(), email = String(req.body.email || "").trim().toLowerCase();
  if (name.length < 2 || !emailOk(email)) return res.status(400).json({ error: "Enter a name and a valid email" });
  const problem = passwordProblem(req.body.password, 12); if (problem) return res.status(400).json({ error: problem });
  const hash = await bcrypt.hash(req.body.password, 12);
  try {
    const id = await withTransaction(async conn => {              // both inserts succeed or neither does
      const [[role]] = await conn.query("SELECT id FROM roles WHERE name = 'manager'");
      const [u] = await conn.query("INSERT INTO users (role_id, name, email, password_hash) VALUES (?,?,?,?)", [role.id, name, email, hash]);
      await conn.query("INSERT INTO managers (user_id, created_by) VALUES (?,?)", [u.insertId, req.staff.id]);
      return u.insertId;
    });
    await logAudit(req, "manager.create", "user", id);
    res.status(201).json({ id });
  } catch (e) { if (e.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "That email is already used" }); throw e; }
}));
// Deactivate / re-activate. Takes effect immediately because requireStaff re-checks is_active on every request.
router.patch("/managers/:id/active", requireSuperAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[t]] = await pool.query("SELECT u.id, u.super_flag, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?", [id]);
  if (!t || !canManageStaff(req.staff.role, t)) return res.status(403).json({ error: "This account cannot be changed" });
  const active = req.body.active ? 1 : 0;
  await pool.query("UPDATE users SET is_active = ? WHERE id = ?", [active, id]);
  await logAudit(req, active ? "manager.activate" : "manager.deactivate", "user", id);
  res.json({ ok: true });
}));
// A manager lost their phone: the Super Admin switches their two-factor sign-in off so they can sign in and set it up again.
router.post("/managers/:id/reset-2fa", requireSuperAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id), [[t]] = await pool.query("SELECT u.id, u.super_flag, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?", [id]);
  if (!t || !canManageStaff(req.staff.role, t)) return res.status(403).json({ error: "This account cannot be changed" });
  await pool.query("UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = NULL, totp_last_step = NULL WHERE id = ?", [id]);
  await logAudit(req, "manager.2fa.reset", "user", id); res.json({ ok: true });
}));
// Phase 4 routers share this file's requireStaff check
router.use(require("./catalog"));
router.use(require("./stock"));
router.use(require("./merchants"));
router.use(require("./production"));
router.use(require("./payroll"));
router.use(require("./orders-admin"));
router.use(require("./returns-admin"));
router.use(require("./reports"));
router.use(require("./storefront-admin"));
module.exports = router;
