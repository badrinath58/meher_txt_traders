// routes/webhooks.js — server-to-server calls from payment/courier providers. No cookies, no CSRF header: they are protected by a secret instead.
const express = require("express");
const { wrap } = require("../auth");
const phonepe = require("../payments/phonepe");
const { settleByMerchantOrderId } = require("../payments/settle");
const { syncByMerchantRefundId } = require("../refunds");
const { flushSafe } = require("../notifications");
const crypto = require("crypto");
const { pool } = require("../db");
const { syncShipment } = require("../shipping/sync");
const router = express.Router();
const secretOk = given => { const s = process.env.COURIER_WEBHOOK_SECRET; if (!s || !given) return false; const a = Buffer.from(String(given)), b = Buffer.from(s); return a.length === b.length && crypto.timingSafeEqual(a, b); };
// Courier status push. Send your secret in the "x-api-key" header. We only read the tracking number from the body, then ASK the courier for the real status (the body is never trusted).
router.post("/courier", wrap(async (req, res) => {
  if (!secretOk(req.get("x-api-key"))) return res.status(401).json({ error: "Invalid key" });
  const b = req.body || {}, awb = String(b.awb || b.waybill || b.AWB || b.awb_code || "");
  if (/^[A-Za-z0-9-]{4,60}$/.test(awb)) {
    const [[s]] = await pool.query("SELECT order_id FROM shipments WHERE tracking_no = ? ORDER BY id DESC LIMIT 1", [awb]);
    if (s) { try { await syncShipment(s.order_id, null); } catch (e) { console.error("courier update failed:", e.message); } }
  }
  await flushSafe(); res.json({ ok: true });
}));
// PhonePe calls this when a payment completes or fails. We (1) check the Authorization header is SHA256(username:password), then
// (2) ignore what the body claims and ask PhonePe's Order Status API for the truth, so a forged call cannot confirm an order.
router.post("/phonepe", wrap(async (req, res) => {
  if (!phonepe.configured()) return res.status(503).json({ error: "Not configured" });
  if (!phonepe.webhookAuthOk(req.get("Authorization"), process.env.PHONEPE_WEBHOOK_USER, process.env.PHONEPE_WEBHOOK_PASS)) return res.status(401).json({ error: "Invalid signature" });
  const p = (req.body && req.body.payload) || {}, ok = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,63}$/.test(v);
  if (ok(p.merchantRefundId)) await syncByMerchantRefundId(p.merchantRefundId);        // refund events: same rule, ask PhonePe for the real state
  else if (ok(p.merchantOrderId)) await settleByMerchantOrderId(p.merchantOrderId);
  await flushSafe(); res.json({ ok: true });
}));
module.exports = router;
