// routes/checkout.js — quote, place order, simulated payment. Mounted behind requireCustomer, so req.customer is always the signed-in shopper.
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap } = require("../auth");
const { http } = require("../stockmath");
const { buildQuote, reserve, finalize, releaseStock, history, getSettings } = require("../orderflow");
const { reconcileAndRelease, settleByMerchantOrderId } = require("../payments/settle");
const phonepe = require("../payments/phonepe");
const shipping = require("../shipping");
const { flushSafe } = require("../notifications");
const router = express.Router();
// Simulated payments confirm orders WITHOUT money, so in production "mock" is treated as OFF no matter what the setting says.
const runtime = require("../runtime");
const paymentsMode = () => { if (runtime.get("online_payments_enabled", "1") === "0") return "off";      // the Super Admin switched online payment off
  const m = process.env.PAYMENTS_MODE || "off"; return m === "mock" && process.env.NODE_ENV === "production" ? "off" : m; };                 // "mock" = simulated, "phonepe" = real PhonePe, anything else = online payment OFF
const onlineReady = () => paymentsMode() === "mock" || (paymentsMode() === "phonepe" && phonepe.configured());   // live mode without credentials counts as OFF
const payOptions = st => ({ cod: st.codEnabled, online: onlineReady() ? (paymentsMode() === "mock" ? "simulated" : "phonepe") : null });

// Step "order summary": prices, coupon, delivery and tax, all calculated on the server from the saved bag.
router.post("/quote", wrap(async (req, res) => {
  await reconcileAndRelease();                                        // free up stock from abandoned payments
  const q = await buildQuote(pool, req.customer.id, req.body.coupon_code);
  res.json({ totals: q.totals, problems: q.problems, coupon: q.coupon ? q.coupon.code : null, payment: payOptions(q.settings) });
}));

router.post("/place", wrap(async (req, res) => {
  const c = req.customer, key = String(req.body.idempotency_key || "").slice(0, 64), method = req.body.payment_method;
  if (key.length < 8) throw http(400, "Missing request key");
  if (!c.email_verified || !c.phone_verified) throw http(403, "Please verify your email and mobile number before ordering");
  if (!["cod", "online"].includes(method)) throw http(400, "Choose a payment method");
  await reconcileAndRelease();
  // Delivery check with the active courier (done BEFORE the transaction: no outside calls while rows are locked)
  const [[pre]] = await pool.query("SELECT pincode FROM customer_addresses WHERE id = ? AND customer_id = ?", [Number(req.body.address_id), c.id]), courier = shipping.active();
  if (pre && courier) {
    const r = await courier.checkPin(pre.pincode, { cod: method === "cod", settings: (await getSettings(pool)).raw });
    if (!r.serviceable) throw http(400, "We cannot deliver to this PIN code" + (method === "cod" ? " with cash on delivery" : "") + " yet");
  }
  const result = await withTransaction(async conn => {
    const [[again]] = await conn.query("SELECT id, order_no, total, status, payment_method FROM orders WHERE idempotency_key = ? AND customer_id = ?", [key, c.id]);
    if (again) return { ...again, repeated: true };                         // same click twice: return the same order
    const st = await getSettings(conn);
    if (method === "cod" && !st.codEnabled) throw http(400, "Cash on delivery is not available");
    if (method === "online" && !onlineReady()) throw http(501, "Online payment is not configured yet");
    // A shopper keeps one open online payment at a time: earlier unpaid orders are cancelled so their stock is freed.
    const [open] = await conn.query("SELECT id FROM orders WHERE customer_id = ? AND status = 'placed' AND confirmed_at IS NULL", [c.id]);
    for (const o of open) { await releaseStock(conn, o.id, "Replaced by a new order"); await conn.query("UPDATE orders SET status = 'cancelled' WHERE id = ?", [o.id]); await history(conn, o.id, "cancelled", "Replaced by a new order"); }
    const [[addr]] = await conn.query("SELECT line1, line2, city, state, pincode FROM customer_addresses WHERE id = ? AND customer_id = ?", [Number(req.body.address_id), c.id]);
    if (!addr) throw http(400, "Choose a delivery address");
    const q = await buildQuote(conn, c.id, req.body.coupon_code, true);
    if (q.problems.length) throw http(409, q.problems.join(". "));
    if (q.coupon) {                                                         // count the coupon use safely (cannot exceed max_uses)
      const [u] = q.coupon.kind === "voucher"                          // a gift voucher loses the amount used; a coupon counts one use
        ? await conn.query("UPDATE coupons SET balance = balance - ?, used_count = used_count + 1 WHERE id = ? AND balance >= ?", [q.totals.discount, q.coupon.id, q.totals.discount])
        : await conn.query("UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)", [q.coupon.id]);
      if (!u.affectedRows) throw http(400, "This coupon has been fully used");
    }
    if (q.totals.lines.some(l => l.digital) && method === "cod") throw http(400, "Gift vouchers must be paid online");
    const t = q.totals;
    const [o] = await conn.query("INSERT INTO orders (order_no, idempotency_key, customer_id, address_snapshot, subtotal, discount, delivery_charge, tax, total, coupon_id, payment_method) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ["TMP" + Date.now() + Math.floor(Math.random() * 1e4), key, c.id, JSON.stringify(addr), t.subtotal, t.discount, t.delivery, t.tax, t.total, q.coupon ? q.coupon.id : null, method]);
    const orderNo = `MT${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(o.insertId).padStart(5, "0")}`;
    await conn.query("UPDATE orders SET order_no = ? WHERE id = ?", [orderNo, o.insertId]);
    for (const l of t.lines) {                                              // snapshot name and price: later catalogue edits never change old orders
      const md = l.measurement_data;
      await conn.query("INSERT INTO order_items (order_id, variant_id, product_name, unit_price, qty, tax, is_made_to_measure, measurement_data, tailoring_notes) VALUES (?,?,?,?,?,?,?,?,?)",
        [o.insertId, l.variant_id, `${l.product_name} (${l.color}, ${l.size})`, l.price, l.qty, l.tax, l.mtm ? 1 : 0, md ? JSON.stringify(md) : null, md && md.notes ? md.notes : null]);
    }
    await history(conn, o.insertId, "placed", "Order placed");
    await reserve(conn, o.insertId, c.id, t.lines, st.minutes);
    if (method === "cod") await finalize(conn, o.insertId, { status: "placed", paymentStatus: "pending", note: "Cash on delivery order confirmed" });
    return { id: o.insertId, order_no: orderNo, total: t.total, status: "placed", payment_method: method };
  });
  await flushSafe();
  res.status(result.repeated ? 200 : 201).json({ order_id: result.id, order_no: result.order_no, total: Number(result.total), payment_method: result.payment_method,
    next: result.payment_method === "online" ? "pay" : "done" });
}));

// SIMULATED payment, for development only. It refuses to run unless PAYMENTS_MODE=mock, so it can never fake a real payment.
router.post("/pay-mock/:orderId", wrap(async (req, res) => {
  if (paymentsMode() !== "mock") throw http(403, "Simulated payments are switched off");
  const id = Number(req.params.orderId), ok = req.body.outcome === "success";
  await withTransaction(async conn => {
    const [[o]] = await conn.query("SELECT id, total, status, payment_status, payment_method, confirmed_at FROM orders WHERE id = ? AND customer_id = ? FOR UPDATE", [id, req.customer.id]);
    if (!o) throw http(404, "Order not found");
    if (o.payment_method !== "online" || o.status !== "placed" || o.confirmed_at) throw http(409, "This order is not waiting for payment");
    await conn.query("INSERT INTO payments (order_id, gateway, merchant_txn_id, idempotency_key, amount, status, is_mock) VALUES (?,'mock',?,?,?,?,1)",
      [id, `MOCK-${id}-${Date.now()}`, `mock-${id}-${Date.now()}`, o.total, ok ? "success" : "failed"]);
    if (ok) await finalize(conn, id, { status: "payment_confirmed", paymentStatus: "paid", note: "Simulated payment confirmed" });
    else { await releaseStock(conn, id, "Payment failed"); await conn.query("UPDATE orders SET status = 'cancelled', payment_status = 'failed' WHERE id = ?", [id]); await history(conn, id, "cancelled", "Simulated payment failed"); }
  });
  res.json({ ok: true, paid: ok });
}));
// Start a real payment: create a PhonePe checkout session and send back its URL. The amount comes from OUR order, never from the browser.
router.post("/pay/:orderId", wrap(async (req, res) => {
  const id = Number(req.params.orderId);
  const [[o]] = await pool.query("SELECT id, total, status, payment_method, confirmed_at FROM orders WHERE id = ? AND customer_id = ?", [id, req.customer.id]); if (!o) throw http(404, "Order not found");
  if (o.payment_method !== "online" || o.status !== "placed" || o.confirmed_at) throw http(409, "This order is not waiting for payment");
  if (paymentsMode() === "mock") return res.json({ mode: "mock" });
  if (!onlineReady()) throw http(501, "Online payment is not configured yet");
  // An attempt started in the last 10 minutes is reused, so double clicks cannot create two payments for one order.
  const [[open]] = await pool.query("SELECT gateway_response FROM payments WHERE order_id = ? AND gateway = 'phonepe' AND status = 'initiated' AND created_at > DATE_SUB(NOW(), INTERVAL 10 MINUTE) ORDER BY id DESC LIMIT 1", [id]);
  const prev = open && (typeof open.gateway_response === "string" ? JSON.parse(open.gateway_response) : open.gateway_response);
  if (prev && prev.redirectUrl) return res.json({ mode: "redirect", url: prev.redirectUrl });
  const merchantOrderId = `MT${id}-${Date.now()}`, st = await getSettings(pool);
  const [p] = await pool.query("INSERT INTO payments (order_id, gateway, merchant_txn_id, idempotency_key, amount, status) VALUES (?,'phonepe',?,?,?,'initiated')", [id, merchantOrderId, merchantOrderId, o.total]);
  const r = await phonepe.createPayment({ merchantOrderId, amountPaise: phonepe.toPaise(o.total), expireAfter: st.minutes * 60,
    redirectUrl: `${process.env.APP_BASE_URL.replace(/\/$/, "")}/payment-result.html?order=${id}` });
  await pool.query("UPDATE payments SET gateway_response = ? WHERE id = ?", [JSON.stringify({ redirectUrl: r.redirectUrl, state: "PENDING" }), p.insertId]);
  res.json({ mode: "redirect", url: r.redirectUrl });
}));
// Called by the "payment result" page after the customer returns. The URL says nothing we trust: we ask PhonePe.
router.post("/verify/:orderId", wrap(async (req, res) => {
  const id = Number(req.params.orderId);
  const [[o0]] = await pool.query("SELECT id FROM orders WHERE id = ? AND customer_id = ?", [id, req.customer.id]); if (!o0) throw http(404, "Order not found");
  const [attempts] = await pool.query("SELECT merchant_txn_id FROM payments WHERE order_id = ? AND gateway = 'phonepe' ORDER BY id DESC LIMIT 3", [id]);
  for (const a of attempts) if ((await settleByMerchantOrderId(a.merchant_txn_id)) === "success") break;
  const [[o]] = await pool.query("SELECT order_no, status, payment_status FROM orders WHERE id = ?", [id]);
  await flushSafe();
  res.json({ order_no: o.order_no, paid: o.payment_status === "paid", cancelled: o.status === "cancelled", pending: o.payment_status !== "paid" && o.status !== "cancelled" });
}));
module.exports = router;
