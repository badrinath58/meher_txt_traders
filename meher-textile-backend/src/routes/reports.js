// routes/reports.js — business reports, charts data, CSV export, finance summary, expenses and the audit log viewer.
// Mounted inside admin.js (requireStaff already ran). Each report says who may see it: a permission code, or "super" (Super Admin only).
// Money, salary and profit reports are Super Admin only; operational reports follow the manager permissions.
const express = require("express");
const { pool } = require("../db");
const { wrap, requireSuperAdmin } = require("../auth");
const { can } = require("../authz");
const { logAudit } = require("../audit");
const { http } = require("../stockmath");
const U = require("../reportutil");
const router = express.Router();

const TZ = U.tzMinutes(process.env.REPORT_TZ || "+05:30");            // the shop's time zone (default India)
const L = col => U.localTs(col, TZ);                                   // column shifted to the shop's calendar
const todayLocal = () => new Date(Date.now() + TZ * 60000).toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() + TZ * 60000 - n * 864e5).toISOString().slice(0, 10);
// Simulated (mock) payments are demo money: reports and finance leave them out.
const REAL_ORDER = "NOT EXISTS (SELECT 1 FROM payments mp WHERE mp.order_id = o.id AND mp.is_mock = 1)";
const PAID = "o.payment_status IN ('paid','partial_refund','refunded')";

function params(q) {
  const ok = d => U.DATE_RE.test(d || "");
  let from = ok(q.from) ? q.from : daysAgo(30), to = ok(q.to) ? q.to : todayLocal();
  if (["daily", "weekly", "monthly", "yearly"].includes(q.period)) ({ from, to } = U.periodRange(q.period, ok(q.date) ? q.date : todayLocal()));
  if (from > to) throw http(400, "The start date is after the end date");
  return { from, to, group: q.group, page: Math.max(1, Number(q.page) || 1), action: String(q.action || "").slice(0, 60), actor_type: ["user", "customer", "system"].includes(q.actor_type) ? q.actor_type : "" };
}
const one = async (sql, args = []) => Number(Object.values((await pool.query(sql, args))[0][0])[0]) || 0;

// ---------- finance numbers for a period ----------
async function financeFor(from, to) {
  const d = col => `DATE(${L(col)}) BETWEEN ? AND ?`, r = [from, to];
  const [expRows] = await pool.query("SELECT category, ROUND(SUM(amount), 2) AS amount FROM expenses WHERE spent_on BETWEEN ? AND ? GROUP BY category", r);
  const [moneyIn, refunds, merchantPaid, tailorPaid, salaryPaid, discounts, gst, receivables, mer, sal, tail] = await Promise.all([
    one(`SELECT COALESCE(SUM(amount),0) FROM payments WHERE status = 'success' AND is_mock = 0 AND ${d("created_at")}`, r),
    one(`SELECT COALESCE(SUM(f.amount),0) FROM refunds f JOIN payments p ON p.id = f.payment_id WHERE f.status = 'processed' AND p.is_mock = 0 AND ${d("f.updated_at")}`, r),
    one("SELECT COALESCE(SUM(amount),0) FROM merchant_payments WHERE paid_on BETWEEN ? AND ?", r),
    one("SELECT COALESCE(SUM(amount),0) FROM tailor_payments WHERE kind IN ('wage','advance') AND paid_on BETWEEN ? AND ?", r),
    one("SELECT COALESCE(SUM(amount),0) FROM salary_payments WHERE paid_on BETWEEN ? AND ?", r),
    one(`SELECT COALESCE(SUM(o.discount),0) FROM orders o WHERE ${PAID} AND ${REAL_ORDER} AND ${d("o.created_at")}`, r),
    one(`SELECT COALESCE(SUM(o.tax),0) FROM orders o WHERE ${PAID} AND ${REAL_ORDER} AND ${d("o.created_at")}`, r),
    one(`SELECT COALESCE(SUM(o.total),0) FROM orders o WHERE o.confirmed_at IS NOT NULL AND o.payment_status = 'pending' AND o.status <> 'cancelled' AND ${REAL_ORDER}`),   // as of now: e.g. cash on delivery not yet collected
    one(`SELECT COALESCE(SUM(owed),0) FROM (SELECT (SELECT COALESCE(SUM(total_amount),0) FROM merchant_purchases WHERE merchant_id = m.id) - (SELECT COALESCE(SUM(amount),0) FROM merchant_payments WHERE merchant_id = m.id) AS owed FROM merchants m) t WHERE owed > 0`),
    one(`SELECT COALESCE(SUM(s.net - COALESCE((SELECT SUM(amount) FROM salary_payments WHERE salary_id = s.id),0)),0) FROM salaries s WHERE s.status <> 'paid'`),
    one(`SELECT COALESCE(SUM(GREATEST(e.earned - COALESCE(p.deduct,0) - COALESCE(p.paid,0), 0)),0) FROM
           (SELECT a.tailor_id, SUM((r.accepted_qty + r.approved_payable_qty) * COALESCE(a.piece_rate,0)) AS earned FROM production_records r JOIN tailor_assignments a ON a.id = r.assignment_id
             JOIN tailors t ON t.id = a.tailor_id WHERE t.payment_type = 'per_piece' GROUP BY a.tailor_id) e
         LEFT JOIN (SELECT tailor_id, SUM(IF(kind='deduction',amount,0)) AS deduct, SUM(IF(kind IN ('wage','advance'),amount,0)) AS paid FROM tailor_payments GROUP BY tailor_id) p ON p.tailor_id = e.tailor_id`)]);
  return U.summarizeFinance({ moneyIn, refunds, merchantPaid, tailorPaid, salaryPaid, expenses: Object.fromEntries(expRows.map(e => [e.category, Number(e.amount)])), discounts, gst, receivables,
    payables: { merchants: mer, salaries: sal, tailors: tail } });
}
function financeLines(s) {                                                    // the same summary as a printable statement
  const line = (label, amount, note = "") => ({ label, amount, note });
  return [line("Money received from customers", s.moneyIn, "online payments + cash on delivery collected"), line("Refunds paid out", s.refunds), line("Net receipts", s.netReceipts),
    line("Paid to merchants", s.merchantPaid), line("Paid to tailors (wages and advances)", s.tailorPaid), line("Employee salaries paid", s.salaryPaid),
    ...Object.entries(s.expenses).map(([k, v]) => line("Expense: " + k.replace(/_/g, " "), v)), line("Total money out", s.moneyOut), line("Net cash flow", s.netCash),
    line("Discounts given (info)", s.discounts), line("GST included in sales (info)", s.gst, "check with your accountant"), line("Still to collect (receivables)", s.receivables, "orders confirmed but unpaid, as of now"),
    line("Owed to merchants", s.payables.merchants, "as of now"), line("Owed in employee salaries", s.payables.salaries, "as of now"), line("Owed to tailors", s.payables.tailors, "as of now"), line("Total payables", s.payablesTotal)];
}

// ---------- the report registry ----------
const REPORTS = {
  sales: { access: "reports.view", title: "Sales", run: async p => {
    const [rows] = await pool.query(`SELECT ${U.groupExpr(p.group, L("o.created_at"))} AS period, COUNT(*) AS orders, ROUND(SUM(o.total),2) AS gross, ROUND(SUM(o.discount),2) AS discount, ROUND(SUM(o.delivery_charge),2) AS delivery, ROUND(SUM(o.tax),2) AS gst
        FROM orders o WHERE ${PAID} AND ${REAL_ORDER} AND DATE(${L("o.created_at")}) BETWEEN ? AND ? GROUP BY period ORDER BY period`, [p.from, p.to]);
    const [ref] = await pool.query(`SELECT ${U.groupExpr(p.group, L("f.updated_at"))} AS period, ROUND(SUM(f.amount),2) AS refunds FROM refunds f JOIN payments pm ON pm.id = f.payment_id
        WHERE f.status = 'processed' AND pm.is_mock = 0 AND DATE(${L("f.updated_at")}) BETWEEN ? AND ? GROUP BY period`, [p.from, p.to]);
    return U.mergeSeries(rows, ref); } },
  products: { access: "reports.view", title: "Best-selling products", run: async p => (await pool.query(
    `SELECT pr.name AS product, SUM(oi.qty) AS units, ROUND(SUM(oi.unit_price * oi.qty),2) AS revenue FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN product_variants v ON v.id = oi.variant_id JOIN products pr ON pr.id = v.product_id
      WHERE o.confirmed_at IS NOT NULL AND o.status <> 'cancelled' AND ${REAL_ORDER} AND DATE(${L("o.created_at")}) BETWEEN ? AND ? GROUP BY pr.id ORDER BY units DESC LIMIT 20`, [p.from, p.to]))[0] },
  categories: { access: "reports.view", title: "Category-wise sales", run: async p => (await pool.query(
    `SELECT c.name AS category, SUM(oi.qty) AS units, ROUND(SUM(oi.unit_price * oi.qty),2) AS revenue FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN product_variants v ON v.id = oi.variant_id JOIN products pr ON pr.id = v.product_id JOIN categories c ON c.id = pr.category_id
      WHERE o.confirmed_at IS NOT NULL AND o.status <> 'cancelled' AND ${REAL_ORDER} AND DATE(${L("o.created_at")}) BETWEEN ? AND ? GROUP BY c.id ORDER BY revenue DESC`, [p.from, p.to]))[0] },
  production: { access: "tailors.manage", title: "Tailor-wise production", run: async p => (await pool.query(
    `SELECT t.name AS tailor, SUM(r.completed_qty) AS completed, SUM(r.accepted_qty) AS accepted, SUM(r.rejected_qty) AS rejected, SUM(r.rework_qty) AS rework FROM production_records r JOIN tailor_assignments a ON a.id = r.assignment_id JOIN tailors t ON t.id = a.tailor_id
      WHERE r.record_date BETWEEN ? AND ? GROUP BY t.id ORDER BY accepted DESC`, [p.from, p.to]))[0] },
  purchases: { access: "merchants.manage", title: "Merchant purchases", run: async p => (await pool.query(
    `SELECT ${U.groupExpr(p.group, "purchase_date")} AS period, COUNT(*) AS purchases, ROUND(SUM(total_amount),2) AS amount FROM merchant_purchases WHERE purchase_date BETWEEN ? AND ? GROUP BY period ORDER BY period`, [p.from, p.to]))[0] },
  merchants: { access: "merchants.manage", title: "Merchant statement summary", run: async p => (await pool.query(
    `SELECT m.merchant_code, m.name, ROUND(COALESCE(SUM(x.total_amount),0),2) AS purchased_in_range,
       ROUND((SELECT COALESCE(SUM(total_amount),0) FROM merchant_purchases WHERE merchant_id = m.id) - (SELECT COALESCE(SUM(amount),0) FROM merchant_payments WHERE merchant_id = m.id),2) AS outstanding_now
       FROM merchants m LEFT JOIN merchant_purchases x ON x.merchant_id = m.id AND x.purchase_date BETWEEN ? AND ? GROUP BY m.id ORDER BY m.name`, [p.from, p.to]))[0] },
  inventory: { access: "reports.view", title: "Inventory movement", run: async p => (await pool.query(
    `SELECT ${U.groupExpr(p.group, L("created_at"))} AS period, SUM(GREATEST(qty_change,0)) AS stock_in, -SUM(LEAST(qty_change,0)) AS stock_out FROM inventory_transactions WHERE DATE(${L("created_at")}) BETWEEN ? AND ? GROUP BY period ORDER BY period`, [p.from, p.to]))[0] },
  stock: { access: "stock.manage", title: "Current stock and value", run: async () => (await pool.query(
    `SELECT pr.name AS product, v.sku, v.color, v.size, i.quantity, i.reserved_qty, i.cost_price, ROUND(i.quantity * i.cost_price,2) AS value FROM inventory i JOIN product_variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id ORDER BY pr.name, v.color, v.size`))[0] },
  orders: { access: "customers.manage", title: "Orders list", run: async p => (await pool.query(
    `SELECT o.order_no, DATE(${L("o.created_at")}) AS date, c.name AS customer, o.status, o.payment_status, o.payment_method, o.total FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE DATE(${L("o.created_at")}) BETWEEN ? AND ? ORDER BY o.id DESC LIMIT 5000`, [p.from, p.to]))[0] },
  subscribers: { access: "super", title: "Newsletter subscribers", run: async () => (await pool.query("SELECT email, created_at FROM newsletter_subscribers WHERE subscribed = 1 ORDER BY id DESC"))[0] },
  expenses: { access: "super", title: "Expenses", run: async p => (await pool.query("SELECT id, spent_on AS date, category, description, amount FROM expenses WHERE spent_on BETWEEN ? AND ? ORDER BY spent_on DESC, id DESC", [p.from, p.to]))[0] },
  finance: { access: "super", title: "Finance statement", run: async p => financeLines(await financeFor(p.from, p.to)) },
  gst: { access: "super", title: "GST summary by rate", run: async p => (await pool.query(
    `SELECT COALESCE(pr.gst_rate, 0) AS gst_rate_percent, ROUND(SUM(oi.unit_price * oi.qty),2) AS sales_value_incl_tax, ROUND(SUM(oi.tax),2) AS tax_amount FROM order_items oi JOIN orders o ON o.id = oi.order_id
      JOIN product_variants v ON v.id = oi.variant_id JOIN products pr ON pr.id = v.product_id WHERE ${PAID} AND ${REAL_ORDER} AND DATE(${L("o.created_at")}) BETWEEN ? AND ? GROUP BY pr.gst_rate ORDER BY gst_rate_percent`, [p.from, p.to]))[0] },
  audit: { access: "super", title: "Audit log", run: async p => {
    const where = ["DATE(" + L("a.created_at") + ") BETWEEN ? AND ?"], args = [p.from, p.to];
    if (p.action) { where.push("a.action LIKE ?"); args.push(`%${p.action}%`); } if (p.actor_type) { where.push("a.actor_type = ?"); args.push(p.actor_type); }
    const [rows] = await pool.query(`SELECT a.id, a.created_at AS time, a.actor_type, COALESCE(u.name, c.name, '') AS actor, a.action, a.entity, a.entity_id, a.ip, a.meta FROM audit_logs a
        LEFT JOIN users u ON a.actor_type = 'user' AND u.id = a.actor_id LEFT JOIN customers c ON a.actor_type = 'customer' AND c.id = a.actor_id WHERE ${where.join(" AND ")} ORDER BY a.id DESC LIMIT 100 OFFSET ?`, [...args, (p.page - 1) * 100]);
    return rows; } }
};
const allowed = (req, def) => def.access === "super" ? req.staff.role === "super_admin" : can(req.staff.role, req.staff.granted, def.access);
function find(req, name) {
  const def = REPORTS[name]; if (!def) throw http(404, "Unknown report");
  if (!allowed(req, def)) throw http(403, "You do not have permission for this report"); return def;
}
router.get("/reports", wrap(async (req, res) => res.json({ reports: Object.entries(REPORTS).filter(([, d]) => allowed(req, d)).map(([name, d]) => ({ name, title: d.title })) })));   // only what this person may see
router.get("/reports/:name", wrap(async (req, res) => { const def = find(req, req.params.name), p = params(req.query); res.json({ from: p.from, to: p.to, rows: await def.run(p) }); }));
router.get("/reports/:name/csv", wrap(async (req, res) => {
  const def = find(req, req.params.name), p = params(req.query), rows = await def.run(p);
  await logAudit(req, "report.export", "report", null, { report: req.params.name, from: p.from, to: p.to });            // exports are logged
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${req.params.name}-${p.from}-to-${p.to}.csv"` }).send(U.toCsv(rows));
}));

// ---------- finance (Super Admin) ----------
router.get("/finance/summary", requireSuperAdmin, wrap(async (req, res) => { const p = params(req.query), s = await financeFor(p.from, p.to); res.json({ from: p.from, to: p.to, summary: s, lines: financeLines(s) }); }));
router.get("/finance/expenses", requireSuperAdmin, wrap(async (req, res) => { const p = params(req.query); res.json({ expenses: await REPORTS.expenses.run(p), categories: U.EXPENSE_CATEGORIES }); }));
router.post("/finance/expenses", requireSuperAdmin, wrap(async (req, res) => {
  const b = req.body, amount = Number(b.amount);
  if (!U.EXPENSE_CATEGORIES.includes(b.category)) throw http(400, "Choose an expense category");
  if (!(amount > 0) || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw http(400, "Enter a valid amount");
  if (!U.DATE_RE.test(b.spent_on || "")) throw http(400, "Enter the date");
  const [r] = await pool.query("INSERT INTO expenses (category, description, amount, spent_on, created_by) VALUES (?,?,?,?,?)", [b.category, String(b.description || "").slice(0, 200) || null, amount, b.spent_on, req.staff.id]);
  await logAudit(req, "expense.create", "expense", r.insertId, { category: b.category, amount }); res.status(201).json({ id: r.insertId });
}));
router.delete("/finance/expenses/:id", requireSuperAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id); const [[e]] = await pool.query("SELECT category, amount FROM expenses WHERE id = ?", [id]); if (!e) throw http(404, "Expense not found");
  await pool.query("DELETE FROM expenses WHERE id = ?", [id]); await logAudit(req, "expense.delete", "expense", id, { category: e.category, amount: Number(e.amount) }); res.json({ ok: true });   // deletions stay visible in the audit log
}));
module.exports = router;
