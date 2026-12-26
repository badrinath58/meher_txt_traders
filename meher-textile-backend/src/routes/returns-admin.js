// routes/returns-admin.js — staff side of returns, refunds, staff alerts and the message outbox. Mounted inside admin.js (requireStaff already ran).
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap, requireSuperAdmin, requirePermission } = require("../auth");
const { can } = require("../authz");
const { logAudit } = require("../audit");
const { http, applyChange } = require("../stockmath");
const R = require("../returns");
const refunds = require("../refunds");
const { enqueue, flush, flushSafe, notifyBackInStock } = require("../notifications");
const { getAlerts } = require("../alerts");
const router = express.Router();
const need = requirePermission("customers.manage");

router.get("/returns", need, wrap(async (req, res) => {
  const where = req.query.status ? "WHERE r.status = ?" : "", args = req.query.status ? [req.query.status] : [];
  const [rows] = await pool.query(`SELECT r.id, r.kind, r.qty, r.reason, r.status, r.created_at, o.order_no, c.name AS customer, oi.product_name,
      (SELECT status FROM refunds f WHERE f.return_id = r.id ORDER BY f.id DESC LIMIT 1) AS refund_status
      FROM returns r JOIN order_items oi ON oi.id = r.order_item_id JOIN orders o ON o.id = oi.order_id JOIN customers c ON c.id = r.customer_id ${where} ORDER BY r.id DESC LIMIT 100`, args);
  res.json({ returns: rows });
}));
router.get("/returns/:id", need, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[r]] = await pool.query(`SELECT r.*, o.order_no, c.name AS customer, c.phone, oi.product_name, oi.unit_price, oi.is_made_to_measure FROM returns r JOIN order_items oi ON oi.id = r.order_item_id
      JOIN orders o ON o.id = oi.order_id JOIN customers c ON c.id = r.customer_id WHERE r.id = ?`, [id]); if (!r) throw http(404, "Return not found");
  const [fs] = await pool.query("SELECT id, amount, method, status, reference, created_at FROM refunds WHERE return_id = ? ORDER BY id", [id]);
  res.json({ return: r, refunds: fs });
}));
// Move a request through the workflow. Each step does its own work (restock at inspection, refund/replacement at completion) in ONE transaction.
router.post("/returns/:id/status", need, wrap(async (req, res) => {
  const id = Number(req.params.id), to = req.body.status, note = String(req.body.note || "").trim().slice(0, 255);
  let refundId = null;
  await withTransaction(async conn => {
    const [[r]] = await conn.query(`SELECT r.*, oi.order_id, oi.variant_id, oi.unit_price, oi.is_made_to_measure, oi.measurement_data, oi.product_name, o.order_no, o.subtotal, o.discount, o.coupon_id
        FROM returns r JOIN order_items oi ON oi.id = r.order_item_id JOIN orders o ON o.id = oi.order_id WHERE r.id = ? FOR UPDATE`, [id]); if (!r) throw http(404, "Return not found");
    if (!R.canMoveReturn(r.status, to)) throw http(409, `Cannot move from ${r.status} to ${to}`);
    if (to === "rejected" && !note) throw http(400, "Write the reason for rejecting");
    const sets = ["status = ?", "reviewed_by = ?"], vals = [to, req.staff.id]; if (note) { sets.push("admin_note = ?"); vals.push(note); }
    if (to === "pickup_scheduled") { if (!/^\d{4}-\d{2}-\d{2}$/.test(req.body.pickup_date || "")) throw http(400, "Enter the pickup date"); sets.push("pickup_date = ?"); vals.push(req.body.pickup_date); }
    if (to === "inspected") {
      if (typeof req.body.inspection_ok !== "boolean") throw http(400, "Record whether the item passed inspection");
      sets.push("inspection_ok = ?"); vals.push(req.body.inspection_ok ? 1 : 0);
      if (req.body.inspection_ok && req.body.restock && !r.is_made_to_measure) {                    // resalable item goes back on the shelf, with a stock-history entry
        const [[inv]] = await conn.query("SELECT quantity, reserved_qty FROM inventory WHERE variant_id = ? FOR UPDATE", [r.variant_id]);
        await conn.query("UPDATE inventory SET quantity = quantity + ? WHERE variant_id = ?", [r.qty, r.variant_id]);
        await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, ref_type, ref_id, note, created_by) VALUES (?,'return',?,'return',?,'Returned item restocked',?)", [r.variant_id, r.qty, id, req.staff.id]);
        sets.push("restocked = 1"); if (inv.quantity - inv.reserved_qty <= 0) await notifyBackInStock(conn, r.variant_id);
      }
    }
    if (to === "completed") {
      if (r.inspection_ok !== 1) throw http(409, "The item did not pass inspection. Reject the request instead.");
      let kind = r.kind;
      if (kind === "replacement" && req.body.convert_to_refund) { kind = "refund"; sets.push("kind = 'refund'"); }
      if (kind === "replacement") {
        if (r.is_made_to_measure) {                                                                 // made-to-measure replacement = a new production task
          const [t] = await conn.query("INSERT INTO tailor_assignments (production_code, order_item_id, garment_type, product_details, qty_required, measurements) VALUES (?,?,?,?,?,?)",
            ["TMP" + Date.now() + id, r.order_item_id, r.product_name, `Replacement for return #${id}`, r.qty, r.measurement_data ? JSON.stringify(r.measurement_data) : null]);
          await conn.query("UPDATE tailor_assignments SET production_code = ? WHERE id = ?", ["PR-" + String(t.insertId).padStart(4, "0"), t.insertId]);
        } else {
          const [[inv]] = await conn.query("SELECT quantity, reserved_qty FROM inventory WHERE variant_id = ? FOR UPDATE", [r.variant_id]);
          let next; try { next = applyChange(inv.quantity, inv.reserved_qty, -r.qty); } catch (e) { throw http(409, "The replacement is out of stock. Complete it as a refund instead."); }
          await conn.query("UPDATE inventory SET quantity = ? WHERE variant_id = ?", [next, r.variant_id]);
          await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, ref_type, ref_id, note, created_by) VALUES (?,'adjustment',?,'return',?,'Replacement sent',?)", [r.variant_id, -r.qty, id, req.staff.id]);
        }
      } else {
        const max = R.refundAmount({ unitPrice: Number(r.unit_price), qty: r.qty, orderSubtotal: Number(r.subtotal), orderDiscount: Number(r.discount) });
        const amount = req.body.amount !== undefined ? Number(req.body.amount) : max;
        if (!(amount > 0) || amount > max + 0.001) throw http(400, `Refund must be more than 0 and at most ${max.toFixed(2)}`);
        const pay = await refunds.mainPayment(conn, r.order_id); if (!pay) throw http(409, "No successful payment found to refund");
        refundId = await refunds.planRefund(conn, { paymentId: pay.id, amount, returnId: id, reason: `Return #${id}`, by: req.staff.id });
        if (r.coupon_id && Number(r.discount) > 0) {       // a gift voucher paid part of this item: that share goes back onto the voucher (a normal coupon's share is simply not refunded)
          const share = Math.round(Number(r.discount) * (Number(r.unit_price) * r.qty) / Number(r.subtotal) * 100) / 100;
          await conn.query("UPDATE coupons SET balance = LEAST(discount_value, balance + ?) WHERE id = ? AND kind = 'voucher'", [share, r.coupon_id]);
        }
      }
    }
    vals.push(id); await conn.query(`UPDATE returns SET ${sets.join(", ")} WHERE id = ?`, vals);   // column names above are fixed by our code, values are parameters
    await enqueue(conn, r.customer_id, "return_update", { orderNo: r.order_no, kind: r.kind, status: to });
  });
  if (refundId) await refunds.executeRefund(refundId);                                               // outside the transaction: the gateway call
  await logAudit(req, "return.status", "return", id, { to }); await flushSafe(); res.json({ ok: true, refund_id: refundId });
}));

// ----- refunds -----
router.get("/refunds", need, wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT f.id, o.order_no, f.amount, f.method, f.status, f.reference, f.reason, f.created_at FROM refunds f JOIN payments p ON p.id = f.payment_id JOIN orders o ON o.id = p.order_id ORDER BY f.id DESC LIMIT 100");
  res.json({ refunds: rows });
}));
router.post("/refunds/:id/mark-paid", need, wrap(async (req, res) => { await refunds.markManual(Number(req.params.id), req.body.reference, req.staff.id); await logAudit(req, "refund.manual", "refund", Number(req.params.id)); await flushSafe(); res.json({ ok: true }); }));
router.post("/refunds/:id/sync", need, wrap(async (req, res) => { await refunds.executeRefund(Number(req.params.id)); await flushSafe(); const [[f]] = await pool.query("SELECT status FROM refunds WHERE id = ?", [Number(req.params.id)]); res.json({ status: f && f.status }); }));
// Refund a late or duplicate payment flagged in Phase 7 (full amount of that payment)
router.post("/payments/:id/refund-flagged", need, wrap(async (req, res) => {
  const id = Number(req.params.id); let refundId;
  await withTransaction(async conn => {
    const [[p]] = await conn.query("SELECT amount, status, JSON_UNQUOTE(JSON_EXTRACT(gateway_response, '$.flag')) AS flag FROM payments WHERE id = ?", [id]);
    if (!p || p.status !== "success" || !["duplicate", "late_payment"].includes(p.flag)) throw http(409, "Only a flagged duplicate or late payment can be refunded here");
    refundId = await refunds.planRefund(conn, { paymentId: id, amount: Number(p.amount), reason: `Flagged payment (${p.flag})`, by: req.staff.id });
  });
  await refunds.executeRefund(refundId); await logAudit(req, "refund.flagged", "payment", id); await flushSafe(); res.json({ ok: true, refund_id: refundId });
}));

// ----- staff alerts: computed live, shown only for the areas this person may see -----
router.get("/alerts", wrap(async (req, res) => {
  const ok = c => can(req.staff.role, req.staff.granted, c);
  res.json({ alerts: await getAlerts(pool, ok) });
}));

// ----- coupon announcement (marketing: only customers who opted in) and the message outbox -----
router.post("/coupons/:id/announce", requireSuperAdmin, wrap(async (req, res) => {
  const [[c]] = await pool.query("SELECT code, discount_type, discount_value, is_active FROM coupons WHERE id = ?", [Number(req.params.id)]); if (!c || !c.is_active) throw http(404, "Active coupon not found");
  const offer = c.discount_type === "percent" ? `${Number(c.discount_value)}% off` : `₹${Number(c.discount_value)} off`;
  const [users] = await pool.query("SELECT id FROM customers WHERE consent_marketing = 1 AND is_active = 1 LIMIT 1000");
  for (const u of users) await enqueue(pool, u.id, "coupon", { code: c.code, offer });
  await logAudit(req, "coupon.announce", "coupon", Number(req.params.id), { recipients: users.length }); await flushSafe(); res.json({ queued_for: users.length });
}));
router.get("/outbox", requireSuperAdmin, wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT id, channel, subject, category, status, attempts, error, created_at FROM notification_outbox ORDER BY id DESC LIMIT 60"); res.json({ messages: rows });
}));
router.post("/outbox/flush", requireSuperAdmin, wrap(async (req, res) => res.json({ processed: await flush(50) })));
module.exports = router;
