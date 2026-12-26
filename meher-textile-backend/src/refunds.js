// refunds.js — creating and settling refunds. A refund is ALWAYS tied to the original payment, can never exceed what was paid, and is sent
// to the gateway once (our merchant_refund_id is unique). Plan inside a transaction, execute after it (no outside calls while rows are locked).
const { pool } = require("./db");
const { http } = require("./stockmath");
const R = require("./returns");
const phonepe = require("./payments/phonepe");
const { enqueue } = require("./notifications");

async function planRefund(conn, { paymentId, amount, returnId = null, reason, by = null }) {
  const [[p]] = await conn.query("SELECT id, order_id, gateway, amount, status, is_mock FROM payments WHERE id = ? FOR UPDATE", [paymentId]);   // lock: two staff cannot refund the same money twice
  if (!p || p.status !== "success") throw http(409, "Only a successful payment can be refunded");
  const [[u]] = await conn.query("SELECT COALESCE(SUM(amount), 0) AS n FROM refunds WHERE payment_id = ? AND status IN ('pending','processed')", [paymentId]);
  const amt = R.capRefund(Number(p.amount), Number(u.n), Number(amount));
  const method = p.gateway === "phonepe" ? "phonepe" : p.is_mock ? "mock" : "manual";          // COD was paid in cash: staff pay it back and record it
  const [r] = await conn.query("INSERT INTO refunds (payment_id, return_id, order_id, amount, method, merchant_refund_id, reason, created_by) VALUES (?,?,?,?,?,?,?,?)",
    [paymentId, returnId, p.order_id, amt, method, phonepe.refundIdFor(paymentId), reason, by]);
  return r.insertId;
}
// The order's own (unflagged) successful payment
async function mainPayment(db, orderId) {
  const [[p]] = await db.query("SELECT id, amount FROM payments WHERE order_id = ? AND status = 'success' AND (gateway_response IS NULL OR JSON_EXTRACT(gateway_response, '$.flag') IS NULL) ORDER BY id LIMIT 1", [orderId]);
  return p || null;
}
// Refund whatever is left of an order's payment (used when a paid order is cancelled). Returns null if nothing is left.
async function planOrderRefund(conn, orderId, reason, by) {
  const p = await mainPayment(conn, orderId); if (!p) return null;
  const [[u]] = await conn.query("SELECT COALESCE(SUM(amount), 0) AS n FROM refunds WHERE payment_id = ? AND status IN ('pending','processed')", [p.id]);
  const left = Math.round((Number(p.amount) - Number(u.n)) * 100) / 100; if (left <= 0) return null;
  return planRefund(conn, { paymentId: p.id, amount: left, reason, by });
}
async function finish(refundId, status, reference, errorCode) {
  await pool.query("UPDATE refunds SET status = ?, reference = COALESCE(?, reference) WHERE id = ? AND status = 'pending'", [status, reference || null, refundId]);
  const [[f]] = await pool.query("SELECT f.amount, f.payment_id, p.amount AS paid, p.gateway_response, o.id AS order_id, o.order_no, o.customer_id FROM refunds f JOIN payments p ON p.id = f.payment_id JOIN orders o ON o.id = p.order_id WHERE f.id = ?", [refundId]);
  if (status === "processed") {
    const resp = typeof f.gateway_response === "string" ? JSON.parse(f.gateway_response || "null") : f.gateway_response;
    if (!resp || !resp.flag) {                                                              // keep the order's payment status in step (not for flagged duplicate/late payments)
      const [[s]] = await pool.query("SELECT COALESCE(SUM(amount), 0) AS n FROM refunds WHERE payment_id = ? AND status = 'processed'", [f.payment_id]);
      await pool.query("UPDATE orders SET payment_status = ? WHERE id = ?", [R.paymentStatusAfter(Number(f.paid), Number(s.n)), f.order_id]);
    }
  }
  if (status !== "pending") await enqueue(pool, f.customer_id, "refund_update", { status: status === "processed" ? "processed" : "being reviewed", amount: f.amount, orderNo: f.order_no });
}
// Send (or re-check) a PhonePe refund. If the outcome of the first call was unknown, the same merchant_refund_id is safe to use again.
async function executeRefund(refundId) {
  const [[f]] = await pool.query("SELECT f.id, f.status, f.method, f.amount, f.merchant_refund_id, f.gateway_refund_id, p.merchant_txn_id FROM refunds f JOIN payments p ON p.id = f.payment_id WHERE f.id = ?", [refundId]);
  if (!f || f.status !== "pending") return;
  if (f.method === "mock") return finish(f.id, "processed", "MOCK");                         // simulated payments get simulated refunds
  if (f.method === "manual") return;                                                        // waits until staff record that they paid it back
  try {
    if (f.gateway_refund_id) { const j = await phonepe.getRefundStatus(f.merchant_refund_id); const s = phonepe.mapRefundState(j.state); if (s !== "pending") await finish(f.id, s, j.refundId, j.errorCode); return; }
    const r = await phonepe.createRefund({ merchantRefundId: f.merchant_refund_id, originalMerchantOrderId: f.merchant_txn_id, amountPaise: phonepe.toPaise(f.amount) });
    if (!r.ok) return finish(f.id, "failed", null, r.errorCode);
    await pool.query("UPDATE refunds SET gateway_refund_id = ? WHERE id = ?", [r.providerRefundId || "PENDING", f.id]);
    const s = phonepe.mapRefundState(r.state); if (s !== "pending") await finish(f.id, s, r.providerRefundId);
  } catch (e) { console.error("refund will be retried:", e.message); }                       // stays pending; the daily job and the staff "Check status" button retry it
}
async function markManual(refundId, reference, by) {
  const [[f]] = await pool.query("SELECT method, status FROM refunds WHERE id = ?", [refundId]);
  if (!f || f.method !== "manual" || f.status !== "pending") throw http(409, "Only a pending manual refund can be marked as paid");
  if (!String(reference || "").trim()) throw http(400, "Enter the bank / UPI reference you paid it with");
  await finish(refundId, "processed", String(reference).trim().slice(0, 80));
}
async function syncPendingRefunds(limit = 20) {
  const [rows] = await pool.query("SELECT id FROM refunds WHERE status = 'pending' AND method = 'phonepe' ORDER BY id LIMIT ?", [limit]);
  for (const r of rows) await executeRefund(r.id);
  return rows.length;
}
// Called by the webhook: find the refund by OUR id, then ask PhonePe (we never trust the webhook body itself).
async function syncByMerchantRefundId(mid) {
  const [[f]] = await pool.query("SELECT id FROM refunds WHERE merchant_refund_id = ?", [mid]); if (f) await executeRefund(f.id);
}
module.exports = { planRefund, planOrderRefund, mainPayment, executeRefund, markManual, syncPendingRefunds, syncByMerchantRefundId };
