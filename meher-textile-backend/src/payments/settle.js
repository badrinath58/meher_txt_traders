// payments/settle.js — decides what a payment's real status is and updates the order. This is the ONLY place that marks an online
// payment as paid, and it only does so after PhonePe's Order Status API says COMPLETED for the right amount.
// Safe to call many times (browser return, webhook, daily clean-up): each payment is settled once, under a row lock.
const { pool, withTransaction } = require("../db");
const { finalize, releaseStock, history, releaseExpired, EXPIRED_ORDER_IDS } = require("../orderflow");
const { logAudit } = require("../audit");
const phonepe = require("./phonepe");
const runtime = require("../runtime");

async function settleByMerchantOrderId(merchantOrderId) {
  const [[p]] = await pool.query("SELECT id, order_id, status, amount FROM payments WHERE merchant_txn_id = ? AND gateway = 'phonepe'", [merchantOrderId]);
  if (!p) return "unknown";
  if (p.status !== "initiated") return p.status;                              // already settled
  const remote = await phonepe.getOrderStatus(merchantOrderId);               // the truth comes from PhonePe, not from the browser
  const state = phonepe.mapState(remote.state);
  if (remote.state === "UNKNOWN" || state === "pending") return "pending";
  const txn = remote.paymentDetails && remote.paymentDetails[0] ? remote.paymentDetails[0].transactionId : null;
  const flag = async (name, status) => pool.query("UPDATE payments SET status = ?, gateway_txn_id = ?, gateway_response = ? WHERE id = ? AND status = 'initiated'",
    [status, txn, JSON.stringify({ state: remote.state, flag: name }), p.id]);   // we store only the state and a flag, never card or account details

  if (state === "failed") {
    await withTransaction(async conn => {
      const [[pay]] = await conn.query("SELECT status FROM payments WHERE id = ? FOR UPDATE", [p.id]); if (pay.status !== "initiated") return;
      await conn.query("UPDATE payments SET status = 'failed', gateway_txn_id = ?, gateway_response = ? WHERE id = ?", [txn, JSON.stringify({ state: remote.state, errorCode: remote.errorCode || null }), p.id]);
      // The order is cancelled only if no OTHER attempt for it is still open (customers can retry within the window).
      const [[others]] = await conn.query("SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND status = 'initiated' AND id <> ?", [p.order_id, p.id]);
      const [[o]] = await conn.query("SELECT status, confirmed_at FROM orders WHERE id = ? FOR UPDATE", [p.order_id]);
      if (!others.n && o && !o.confirmed_at && o.status === "placed") {
        await releaseStock(conn, p.order_id, "Payment failed");
        await conn.query("UPDATE orders SET status = 'cancelled', payment_status = 'failed' WHERE id = ?", [p.order_id]); await history(conn, p.order_id, "cancelled", "Payment failed");
      }
    });
    return "failed";
  }
  // COMPLETED: the amount must match exactly, otherwise a human reviews it.
  if (!phonepe.amountMatches(remote, p.amount)) { await flag("amount_mismatch", "initiated"); await logAudit({ ip: null }, "payment.amount_mismatch", "payment", p.id); return "review"; }
  try {
    return await withTransaction(async conn => {
      const [[pay]] = await conn.query("SELECT status FROM payments WHERE id = ? FOR UPDATE", [p.id]); if (pay.status !== "initiated") return pay.status;
      const confirmed = await finalize(conn, p.order_id, { status: "payment_confirmed", paymentStatus: "paid", note: "PhonePe payment verified" });
      // confirmed === false means the order was ALREADY paid by another attempt: this is a duplicate payment that must be refunded.
      await conn.query("UPDATE payments SET status = 'success', gateway_txn_id = ?, gateway_response = ? WHERE id = ?", [txn, JSON.stringify({ state: remote.state, flag: confirmed ? null : "duplicate" }), p.id]);
      const pct = Number(runtime.get("gateway_fee_percent", "0"));                  // optional estimate, set by the Super Admin; replace with the real figure from your PhonePe statement
      if (pct > 0 && confirmed) await conn.query("INSERT INTO expenses (category, description, amount, spent_on) VALUES ('gateway_fee', ?, ?, CURDATE())", [`Estimated PhonePe fee, order ${p.order_id}`, Math.round(Number(p.amount) * pct) / 100]);
      return "success";
    });
  } catch (e) {
    if (e.status !== 409) throw e;
    await flag("late_payment", "success");     // money arrived after the stock reservation was released: order stays cancelled, refund needed (Phase 8)
    return "late";
  }
}
// Reconcile orders waiting for payment, THEN release the stock of the ones that are still unpaid. Used before checkout and by the daily job.
async function reconcileAndRelease() {
  if (phonepe.configured()) {
    const [rows] = await pool.query(`SELECT merchant_txn_id FROM payments WHERE gateway = 'phonepe' AND status = 'initiated' AND order_id IN (${EXPIRED_ORDER_IDS}) LIMIT 50`);   // only payments that are about to be cancelled
    for (const r of rows) { try { await settleByMerchantOrderId(r.merchant_txn_id); } catch (e) { console.error("reconcile failed:", e.message); } }
  }
  return releaseExpired();
}
module.exports = { settleByMerchantOrderId, reconcileAndRelease };
