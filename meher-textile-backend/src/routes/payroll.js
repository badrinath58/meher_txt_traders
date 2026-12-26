// routes/payroll.js — tailor payments, employees, attendance, salaries. Salary data needs payroll.manage; employee details need employees.view.
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap, requirePermission } = require("../auth");
const { can } = require("../authz");
const { logAudit } = require("../audit");
const { http } = require("../stockmath");
const { phoneOk, moneyOk } = require("../validate");
const { pieceEarnings, tailorBalance, grossSalary, netSalary } = require("../payroll");
const router = express.Router();
const pay = requirePermission("payroll.manage"), view = requirePermission("employees.view");
const DATE = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const code = (prefix, id) => `${prefix}-${String(id).padStart(4, "0")}`;

// ----- tailor ledger and payments (earned vs paid) -----
async function ledger(db, tailorId, month) {
  const [[t]] = await db.query("SELECT id, name, payment_type, monthly_salary FROM tailors WHERE id = ?", [tailorId]); if (!t) throw http(404, "Tailor not found");
  let earned = 0;
  if (t.payment_type === "per_piece") {
    const [rows] = await db.query(
      `SELECT r.accepted_qty AS accepted, r.approved_payable_qty AS approved, a.piece_rate AS rate FROM production_records r JOIN tailor_assignments a ON a.id = r.assignment_id
        WHERE a.tailor_id = ?` + (month ? " AND DATE_FORMAT(r.record_date, '%Y-%m') = ?" : ""), month ? [tailorId, month] : [tailorId]);
    earned = pieceEarnings(rows);                                             // accepted (and manager-approved) pieces x the rate saved on the task
  } else { if (!month) throw http(400, "Choose a month for a monthly-salary tailor"); earned = Number(t.monthly_salary); }
  const [payments] = await db.query("SELECT id, kind, amount, paid_on, method, receipt_no, period_month, status FROM tailor_payments WHERE tailor_id = ?" + (month ? " AND period_month = ?" : "") + " ORDER BY id DESC", month ? [tailorId, month] : [tailorId]);
  return { tailor: t, ...tailorBalance({ earned, payments }), payments };
}
router.get("/tailors/:id/ledger", pay, wrap(async (req, res) => {
  const month = MONTH.test(req.query.month || "") ? req.query.month : null; res.json(await ledger(pool, Number(req.params.id), month));
}));
router.post("/tailors/:id/payments", pay, wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body, amount = Number(b.amount);
  if (!["wage", "advance", "deduction"].includes(b.kind)) throw http(400, "Choose wage, advance or deduction");
  if (!(amount > 0) || !moneyOk(amount)) throw http(400, "Enter a valid amount");
  if (!MONTH.test(b.period_month || "")) throw http(400, "Choose the wage month");
  if (b.kind !== "deduction" && !DATE.test(b.paid_on || "")) throw http(400, "Enter the payment date");
  const rid = await withTransaction(async conn => {
    await conn.query("SELECT id FROM tailors WHERE id = ? FOR UPDATE", [id]);  // lock so two payments cannot overpay together
    const l = await ledger(conn, id, b.period_month);
    if (b.kind === "wage" && amount > l.balance + 0.001) throw http(409, `Wage is more than the balance owed (${l.balance.toFixed(2)}). Record an advance instead if paying ahead.`);
    const [r] = await conn.query("INSERT INTO tailor_payments (tailor_id, kind, period_month, amount, paid_on, method, status, created_by) VALUES (?,?,?,?,?,?,?,?)",
      [id, b.kind, b.period_month, amount, b.paid_on || null, b.method || null, b.kind === "wage" && amount < l.balance - 0.001 ? "partial" : "paid", req.staff.id]);
    await conn.query("UPDATE tailor_payments SET receipt_no = ? WHERE id = ?", [code("RCPT-T", r.insertId), r.insertId]); return r.insertId;   // receipt number
  });
  await logAudit(req, "tailor.payment", "tailor", id, { kind: b.kind, amount }); res.status(201).json({ id: rid, receipt_no: code("RCPT-T", rid) });
}));

// ----- employees (fixed salary staff; tailors are separate) -----
router.get("/employees", view, wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT id, employee_code, name, phone, job_role, joining_date, monthly_salary, is_active FROM employees ORDER BY name");
  const canSalary = can(req.staff.role, req.staff.granted, "payroll.manage");          // salary figures are hidden from anyone without payroll permission
  res.json({ employees: rows.map(e => canSalary ? e : { ...e, monthly_salary: undefined }) });
}));
router.post("/employees", pay, wrap(async (req, res) => {
  const b = req.body, sal = Number(b.monthly_salary || 0);
  if (String(b.name || "").trim().length < 2 || String(b.job_role || "").trim().length < 2) throw http(400, "Enter the name and job role");
  if (b.phone && !phoneOk(b.phone)) throw http(400, "Enter a valid 10-digit phone number");
  if (!moneyOk(sal)) throw http(400, "Enter a valid monthly salary");
  const id = await withTransaction(async conn => {
    const [r] = await conn.query("INSERT INTO employees (employee_code, name, phone, job_role, joining_date, monthly_salary) VALUES (?,?,?,?,?,?)",
      ["TMP" + Date.now(), b.name.trim(), b.phone || null, b.job_role.trim(), DATE.test(b.joining_date || "") ? b.joining_date : null, sal]);
    await conn.query("UPDATE employees SET employee_code = ? WHERE id = ?", [code("EMP", r.insertId), r.insertId]); return r.insertId;
  });
  await logAudit(req, "employee.create", "employee", id); res.status(201).json({ id });
}));
router.patch("/employees/:id", pay, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (req.body.is_active !== undefined) await pool.query("UPDATE employees SET is_active = ? WHERE id = ?", [req.body.is_active ? 1 : 0, id]);
  if (req.body.job_role !== undefined) { if (String(req.body.job_role).trim().length < 2) throw http(400, "Enter the job role"); await pool.query("UPDATE employees SET job_role = ? WHERE id = ?", [String(req.body.job_role).trim().slice(0, 60), id]); }
  if (req.body.phone !== undefined) { if (req.body.phone && !phoneOk(req.body.phone)) throw http(400, "Enter a valid 10-digit phone number"); await pool.query("UPDATE employees SET phone = ? WHERE id = ?", [req.body.phone || null, id]); }
  if (req.body.monthly_salary !== undefined) { if (!moneyOk(Number(req.body.monthly_salary))) throw http(400, "Invalid salary"); await pool.query("UPDATE employees SET monthly_salary = ? WHERE id = ?", [Number(req.body.monthly_salary), id]); }   // future salaries only: generated ones keep their amount
  await logAudit(req, "employee.update", "employee", id); res.json({ ok: true });
}));
router.post("/attendance", pay, wrap(async (req, res) => {                              // one row per employee per day; marking again updates it
  const b = req.body; if (!DATE.test(b.att_date || "") || !["present", "absent", "half_day", "leave"].includes(b.status)) throw http(400, "Enter a date and a status");
  await pool.query("INSERT INTO attendance (employee_id, att_date, status) VALUES (?,?,?) ON DUPLICATE KEY UPDATE status = VALUES(status)", [Number(b.employee_id), b.att_date, b.status]);
  res.json({ ok: true });
}));
router.get("/employees/:id/attendance", view, wrap(async (req, res) => {
  const month = MONTH.test(req.query.month || "") ? req.query.month : null; if (!month) throw http(400, "Choose a month");
  const [rows] = await pool.query("SELECT att_date, status FROM attendance WHERE employee_id = ? AND DATE_FORMAT(att_date, '%Y-%m') = ? ORDER BY att_date", [Number(req.params.id), month]);
  const counts = rows.reduce((c, r) => (c[r.status] = (c[r.status] || 0) + 1, c), {}); res.json({ days: rows, counts });
}));

// ----- monthly salaries -----
router.post("/salaries/generate", pay, wrap(async (req, res) => {
  const b = req.body, id = Number(b.employee_id), deductions = Number(b.deductions || 0), advances = Number(b.advances || 0);
  if (!MONTH.test(b.period_month || "")) throw http(400, "Choose a month");
  const [[e]] = await pool.query("SELECT monthly_salary FROM employees WHERE id = ? AND is_active = 1", [id]); if (!e) throw http(404, "Active employee not found");
  const [att] = await pool.query("SELECT status, COUNT(*) AS n FROM attendance WHERE employee_id = ? AND DATE_FORMAT(att_date, '%Y-%m') = ? GROUP BY status", [id, b.period_month]);
  const n = s => Number((att.find(a => a.status === s) || {}).n || 0);
  const [[setting]] = await pool.query("SELECT setting_value FROM settings WHERE setting_key = 'payroll_leave_paid'");
  const [y, m] = b.period_month.split("-").map(Number), days = new Date(y, m, 0).getDate();
  const gross = grossSalary({ monthly: e.monthly_salary, daysInMonth: days, present: n("present"), half: n("half_day"), leave: n("leave"), leavePaid: setting && setting.setting_value === "1" });
  const net = netSalary(gross, deductions, advances);
  try {
    const [r] = await pool.query("INSERT INTO salaries (employee_id, period_month, gross, deductions, advances, net) VALUES (?,?,?,?,?,?)", [id, b.period_month, gross, deductions, advances, net]);
    await logAudit(req, "salary.generate", "salary", r.insertId); res.status(201).json({ id: r.insertId, gross, net });
  } catch (err) { if (err.code === "ER_DUP_ENTRY") throw http(409, "Salary for this month was already generated"); throw err; }
}));
router.get("/salaries", pay, wrap(async (req, res) => {
  const month = MONTH.test(req.query.month || "") ? req.query.month : null; if (!month) throw http(400, "Choose a month");
  const [rows] = await pool.query(`SELECT s.id, e.employee_code, e.name, s.period_month, s.gross, s.deductions, s.advances, s.net, s.status,
      COALESCE((SELECT SUM(amount) FROM salary_payments WHERE salary_id = s.id), 0) AS paid FROM salaries s JOIN employees e ON e.id = s.employee_id WHERE s.period_month = ? ORDER BY e.name`, [month]);
  res.json({ salaries: rows });
}));
router.post("/salaries/:id/pay", pay, wrap(async (req, res) => {                          // partial payments allowed, overpaying is not
  const id = Number(req.params.id), amount = Number(req.body.amount);
  if (!(amount > 0) || !moneyOk(amount) || !DATE.test(req.body.paid_on || "")) throw http(400, "Enter a valid amount and date");
  await withTransaction(async conn => {
    const [[s]] = await conn.query("SELECT net FROM salaries WHERE id = ? FOR UPDATE", [id]); if (!s) throw http(404, "Salary not found");
    const [[p]] = await conn.query("SELECT COALESCE(SUM(amount),0) AS paid FROM salary_payments WHERE salary_id = ?", [id]);
    const left = Number(s.net) - Number(p.paid); if (amount > left + 0.001) throw http(409, `Only ${left.toFixed(2)} is left to pay`);
    await conn.query("INSERT INTO salary_payments (salary_id, amount, paid_on, method, created_by) VALUES (?,?,?,?,?)", [id, amount, req.body.paid_on, req.body.method || null, req.staff.id]);
    await conn.query("UPDATE salaries SET status = ? WHERE id = ?", [amount >= left - 0.001 ? "paid" : "partial", id]);
  });
  await logAudit(req, "salary.pay", "salary", id, { amount }); res.status(201).json({ ok: true });
}));
// Overall payroll: fixed salaries and tailor pay are reported side by side but kept separate
router.get("/payroll-summary", pay, wrap(async (req, res) => {
  const month = MONTH.test(req.query.month || "") ? req.query.month : null; if (!month) throw http(400, "Choose a month");
  const one = async (sql, p) => Number(Object.values((await pool.query(sql, p))[0][0])[0]);
  const [salNet, salPaid, pieceEarned, monthlyTailors, tailorPaid] = await Promise.all([
    one("SELECT COALESCE(SUM(net),0) FROM salaries WHERE period_month = ?", [month]),
    one("SELECT COALESCE(SUM(sp.amount),0) FROM salary_payments sp JOIN salaries s ON s.id = sp.salary_id WHERE s.period_month = ?", [month]),
    one(`SELECT COALESCE(SUM((r.accepted_qty + r.approved_payable_qty) * COALESCE(a.piece_rate,0)),0) FROM production_records r JOIN tailor_assignments a ON a.id = r.assignment_id
          JOIN tailors t ON t.id = a.tailor_id WHERE t.payment_type = 'per_piece' AND DATE_FORMAT(r.record_date, '%Y-%m') = ?`, [month]),
    one("SELECT COALESCE(SUM(monthly_salary),0) FROM tailors WHERE payment_type = 'monthly' AND is_active = 1", []),
    one("SELECT COALESCE(SUM(amount),0) FROM tailor_payments WHERE kind IN ('wage','advance') AND period_month = ?", [month])]);
  res.json({ employees: { payable: salNet, paid: salPaid }, tailors: { earned: pieceEarned + monthlyTailors, paid: tailorPaid }, totalPayable: salNet + pieceEarned + monthlyTailors, totalPaid: salPaid + tailorPaid });
}));
router.patch("/settings/leave-paid", requirePermission("payroll.manage"), wrap(async (req, res) => {   // business policy switch: are leave days paid?
  await pool.query("UPDATE settings SET setting_value = ? WHERE setting_key = 'payroll_leave_paid'", [req.body.paid ? "1" : "0"]); await logAudit(req, "settings.leave_paid", "setting", null); res.json({ ok: true });
}));
module.exports = router;
