// routes/production.js — tailors, production tasks, daily records, reports. Needs tailors.manage (Super Admin always passes).
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap, requirePermission } = require("../auth");
const { logAudit } = require("../audit");
const { http } = require("../stockmath");
const { phoneOk, moneyOk } = require("../validate");
const { canMove, checkRecord, summarize } = require("../payroll");
const router = express.Router();
const need = requirePermission("tailors.manage");
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const code = (prefix, id) => `${prefix}-${String(id).padStart(4, "0")}`;       // readable IDs like TL-0001

// ----- tailors -----
router.get("/tailors", need, wrap(async (req, res) => {
  const sub = col => `COALESCE((SELECT SUM(${col}) FROM production_records r JOIN tailor_assignments a ON a.id = r.assignment_id WHERE a.tailor_id = t.id), 0)`;
  const [rows] = await pool.query(
    `SELECT t.id, t.tailor_code, t.name, t.phone, t.address, t.joining_date, t.payment_type, t.per_piece_rate, t.monthly_salary, t.is_active,
            COALESCE((SELECT SUM(qty_required) FROM tailor_assignments a WHERE a.tailor_id = t.id), 0) AS assigned,
            ${sub("r.completed_qty")} AS completed, ${sub("r.accepted_qty")} AS accepted, ${sub("r.rejected_qty")} AS rejected
       FROM tailors t ORDER BY t.name`);
  res.json({ tailors: rows.map(t => ({ ...t, pending: Number(t.assigned) - Number(t.completed) })) });
}));
router.post("/tailors", need, wrap(async (req, res) => {
  const b = req.body, rate = Number(b.per_piece_rate), sal = Number(b.monthly_salary);
  if (String(b.name || "").trim().length < 2) throw http(400, "Enter the tailor's name");
  if (b.phone && !phoneOk(b.phone)) throw http(400, "Enter a valid 10-digit phone number");
  if (!["per_piece", "monthly"].includes(b.payment_type)) throw http(400, "Choose per-piece or monthly payment");
  if (b.payment_type === "per_piece" && !(rate > 0 && moneyOk(rate))) throw http(400, "Enter the per-garment rate");
  if (b.payment_type === "monthly" && !(sal > 0 && moneyOk(sal))) throw http(400, "Enter the monthly salary");
  const id = await withTransaction(async conn => {
    const [r] = await conn.query("INSERT INTO tailors (tailor_code, name, phone, address, joining_date, payment_type, per_piece_rate, monthly_salary) VALUES (?,?,?,?,?,?,?,?)",
      ["TMP" + Date.now(), b.name.trim(), b.phone || null, b.address || null, DATE.test(b.joining_date || "") ? b.joining_date : null, b.payment_type,
       b.payment_type === "per_piece" ? rate : null, b.payment_type === "monthly" ? sal : null]);
    await conn.query("UPDATE tailors SET tailor_code = ? WHERE id = ?", [code("TL", r.insertId), r.insertId]); return r.insertId;
  });
  await logAudit(req, "tailor.create", "tailor", id); res.status(201).json({ id });
}));
router.patch("/tailors/:id", need, wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body;
  if (b.is_active !== undefined) await pool.query("UPDATE tailors SET is_active = ? WHERE id = ?", [b.is_active ? 1 : 0, id]);
  if (b.per_piece_rate !== undefined) { if (!(Number(b.per_piece_rate) > 0)) throw http(400, "Invalid rate"); await pool.query("UPDATE tailors SET per_piece_rate = ? WHERE id = ? AND payment_type = 'per_piece'", [Number(b.per_piece_rate), id]); } // old tasks keep their own rate
  if (b.phone !== undefined) { if (b.phone && !phoneOk(b.phone)) throw http(400, "Enter a valid 10-digit phone number"); await pool.query("UPDATE tailors SET phone = ? WHERE id = ?", [b.phone || null, id]); }
  if (b.address !== undefined) await pool.query("UPDATE tailors SET address = ? WHERE id = ?", [String(b.address || "").slice(0, 300) || null, id]);
  if (b.monthly_salary !== undefined) { if (!(Number(b.monthly_salary) > 0 && moneyOk(Number(b.monthly_salary)))) throw http(400, "Invalid salary"); await pool.query("UPDATE tailors SET monthly_salary = ? WHERE id = ? AND payment_type = 'monthly'", [Number(b.monthly_salary), id]); }
  await logAudit(req, "tailor.update", "tailor", id); res.json({ ok: true });
}));

// ----- production tasks -----
router.get("/production", need, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT a.id, a.production_code, a.garment_type, a.product_details, a.qty_required, a.status, a.due_on, a.assigned_on, a.order_item_id, t.name AS tailor,
            COALESCE(SUM(r.completed_qty),0) AS completed, COALESCE(SUM(r.accepted_qty),0) AS accepted, COALESCE(SUM(r.rejected_qty),0) AS rejected, COALESCE(SUM(r.rework_qty),0) AS rework
       FROM tailor_assignments a LEFT JOIN tailors t ON t.id = a.tailor_id LEFT JOIN production_records r ON r.assignment_id = a.id GROUP BY a.id ORDER BY a.id DESC LIMIT 200`);
  const today = new Date().toISOString().slice(0, 10);
  res.json({ tasks: rows.map(a => ({ ...a, pending: Math.max(a.qty_required - a.completed, 0),
    overdue: !!a.due_on && String(a.due_on).slice(0, 10) < today && !["completed", "ready_for_dispatch"].includes(a.status) })) });   // overdue = past due date and not finished
}));
router.post("/production", need, wrap(async (req, res) => {
  const b = req.body, qty = Number(b.qty_required), tailorId = b.tailor_id ? Number(b.tailor_id) : null;
  if (String(b.garment_type || "").trim().length < 2) throw http(400, "Enter the garment type");
  if (!Number.isInteger(qty) || qty < 1 || qty > 10000) throw http(400, "Quantity must be a whole number from 1 to 10000");
  if (b.due_on && !DATE.test(b.due_on)) throw http(400, "Invalid due date");
  const id = await withTransaction(async conn => {
    let rate = null;
    if (tailorId) {
      const [[t]] = await conn.query("SELECT is_active, payment_type, per_piece_rate FROM tailors WHERE id = ?", [tailorId]);
      if (!t || !t.is_active) throw http(400, "Choose an active tailor");
      rate = t.payment_type === "per_piece" ? t.per_piece_rate : null;        // rate is copied onto the task now
    }
    const [r] = await conn.query(
      "INSERT INTO tailor_assignments (production_code, order_item_id, tailor_id, garment_type, product_details, qty_required, piece_rate, measurements, fabric_notes, assigned_on, due_on, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      ["TMP" + Date.now(), b.order_item_id ? Number(b.order_item_id) : null, tailorId, b.garment_type.trim(), b.product_details || null, qty, rate,
       b.measurements ? JSON.stringify(b.measurements) : null, b.fabric_notes || null, tailorId ? new Date().toISOString().slice(0, 10) : null, b.due_on || null, tailorId ? "assigned" : "pending_assignment"]);
    await conn.query("UPDATE tailor_assignments SET production_code = ? WHERE id = ?", [code("PR", r.insertId), r.insertId]); return r.insertId;
  });
  await logAudit(req, "production.create", "production", id); res.status(201).json({ id });
}));
router.post("/production/:id/assign", need, wrap(async (req, res) => {          // assign (or change tailor) before any work is recorded
  const id = Number(req.params.id), tailorId = Number(req.body.tailor_id);
  await withTransaction(async conn => {
    const [[a]] = await conn.query("SELECT status FROM tailor_assignments WHERE id = ? FOR UPDATE", [id]); if (!a) throw http(404, "Task not found");
    const [[n]] = await conn.query("SELECT COUNT(*) AS n FROM production_records WHERE assignment_id = ?", [id]);
    if (n.n > 0 || !["pending_assignment", "assigned"].includes(a.status)) throw http(409, "Work has already started on this task");
    const [[t]] = await conn.query("SELECT is_active, payment_type, per_piece_rate FROM tailors WHERE id = ?", [tailorId]); if (!t || !t.is_active) throw http(400, "Choose an active tailor");
    await conn.query("UPDATE tailor_assignments SET tailor_id = ?, piece_rate = ?, assigned_on = CURDATE(), status = 'assigned' WHERE id = ?", [tailorId, t.payment_type === "per_piece" ? t.per_piece_rate : null, id]);
  });
  await logAudit(req, "production.assign", "production", id); res.json({ ok: true });
}));
router.post("/production/:id/status", need, wrap(async (req, res) => {
  const id = Number(req.params.id), to = req.body.status;
  const [[a]] = await pool.query("SELECT status, tailor_id FROM tailor_assignments WHERE id = ?", [id]); if (!a) throw http(404, "Task not found");
  if (!canMove(a.status, to)) throw http(409, `Cannot move from ${a.status} to ${to}`);
  if (!a.tailor_id) throw http(409, "Assign a tailor first");
  await pool.query("UPDATE tailor_assignments SET status = ? WHERE id = ?", [to, id]); await logAudit(req, "production.status", "production", id, { to }); res.json({ ok: true });
}));
// Daily record. The task row is locked so two managers cannot push the total past the required quantity.
router.post("/production/:id/records", need, wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body, q = k => Number(b[k] || 0);
  if (!DATE.test(b.record_date || "")) throw http(400, "Enter the date of the work");
  await withTransaction(async conn => {
    const [[a]] = await conn.query("SELECT tailor_id, qty_required, status FROM tailor_assignments WHERE id = ? FOR UPDATE", [id]); if (!a) throw http(404, "Task not found");
    if (!a.tailor_id) throw http(409, "Assign a tailor first");
    if (["pending_assignment", "completed", "ready_for_dispatch"].includes(a.status)) throw http(409, "Work cannot be recorded in this status");
    const [[s]] = await conn.query("SELECT COALESCE(SUM(completed_qty),0) AS done FROM production_records WHERE assignment_id = ?", [id]);
    checkRecord({ required: a.qty_required, alreadyCompleted: Number(s.done), completed: q("completed_qty"), accepted: q("accepted_qty"), rejected: q("rejected_qty"), rework: q("rework_qty") });
    await conn.query("INSERT INTO production_records (assignment_id, record_date, completed_qty, accepted_qty, rejected_qty, rework_qty, created_by) VALUES (?,?,?,?,?,?,?)",
      [id, b.record_date, q("completed_qty"), q("accepted_qty"), q("rejected_qty"), q("rework_qty"), req.staff.id]);
  });
  await logAudit(req, "production.record", "production", id); res.status(201).json({ ok: true });
}));
router.get("/production/:id", need, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[a]] = await pool.query("SELECT a.*, t.name AS tailor FROM tailor_assignments a LEFT JOIN tailors t ON t.id = a.tailor_id WHERE a.id = ?", [id]); if (!a) throw http(404, "Task not found");
  const [records] = await pool.query("SELECT id, record_date, completed_qty, accepted_qty, rejected_qty, rework_qty, approved_payable_qty FROM production_records WHERE assignment_id = ? ORDER BY record_date, id", [id]);
  const summary = summarize(a.qty_required, records.map(r => ({ completed: r.completed_qty, accepted: r.accepted_qty, rejected: r.rejected_qty, rework: r.rework_qty, approved: r.approved_payable_qty })));
  res.json({ task: a, records, summary });
}));
// Paying for rejected/rework pieces needs a manager with PAYROLL authority; their id is stored on the record.
router.post("/production/records/:id/approve-payable", requirePermission("payroll.manage"), wrap(async (req, res) => {
  const id = Number(req.params.id), qty = Number(req.body.qty);
  await withTransaction(async conn => {
    const [[r]] = await conn.query("SELECT rejected_qty, rework_qty, approved_payable_qty FROM production_records WHERE id = ? FOR UPDATE", [id]); if (!r) throw http(404, "Record not found");
    if (!Number.isInteger(qty) || qty < 1 || r.approved_payable_qty + qty > r.rejected_qty + r.rework_qty) throw http(409, "Cannot approve more pieces than were rejected or sent for rework");
    await conn.query("UPDATE production_records SET approved_payable_qty = approved_payable_qty + ?, approved_by = ? WHERE id = ?", [qty, req.staff.id, id]);
  });
  await logAudit(req, "production.approve_payable", "production_record", id, { qty }); res.json({ ok: true });
}));
// Tailor-wise and date-wise report
router.get("/production-report", need, wrap(async (req, res) => {
  const from = DATE.test(req.query.from || "") ? req.query.from : "1970-01-01", to = DATE.test(req.query.to || "") ? req.query.to : "2999-12-31";
  const [byTailor] = await pool.query(
    `SELECT t.name AS tailor, SUM(r.completed_qty) AS completed, SUM(r.accepted_qty) AS accepted, SUM(r.rejected_qty) AS rejected, SUM(r.rework_qty) AS rework
       FROM production_records r JOIN tailor_assignments a ON a.id = r.assignment_id JOIN tailors t ON t.id = a.tailor_id WHERE r.record_date BETWEEN ? AND ? GROUP BY t.id ORDER BY t.name`, [from, to]);
  const [byDate] = await pool.query("SELECT record_date, SUM(completed_qty) AS completed, SUM(accepted_qty) AS accepted, SUM(rejected_qty) AS rejected FROM production_records WHERE record_date BETWEEN ? AND ? GROUP BY record_date ORDER BY record_date DESC", [from, to]);
  res.json({ byTailor, byDate });
}));
module.exports = router;
