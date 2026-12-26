// routes/orders-admin.js — staff order handling, coupons and business settings. Mounted inside admin.js (requireStaff already ran).
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap, requireSuperAdmin, requirePermission } = require("../auth");
const { logAudit } = require("../audit");
const { http } = require("../stockmath");
const { cancelOrder, advanceOrder } = require("../orderflow");
const shipping = require("../shipping");
const phonepe = require("../payments/phonepe");
const { check } = require("../configcheck");
const { checkCampaign } = require("../pricing");
const { syncShipment } = require("../shipping/sync");
const { getSettings } = require("../orderflow");
const refunds = require("../refunds");
const { flushSafe } = require("../notifications");
const { renderInvoice } = require("../invoice");
const router = express.Router();
const need = requirePermission("customers.manage");

router.get("/orders", need, wrap(async (req, res) => {
  const q = String(req.query.q || "").trim(), status = req.query.status, where = [], args = [];
  if (status) { where.push("o.status = ?"); args.push(status); }
  if (q) { where.push("(o.order_no LIKE ? OR c.name LIKE ? OR c.email LIKE ?)"); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }       // parameters, never string-joined
  const [rows] = await pool.query(`SELECT o.id, o.order_no, c.name AS customer, o.status, o.payment_status, o.payment_method, o.total, o.created_at FROM orders o JOIN customers c ON c.id = o.customer_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY o.id DESC LIMIT 100`, args);
  res.json({ orders: rows });
}));
router.get("/orders/:id", need, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[o]] = await pool.query("SELECT o.*, c.name AS customer, c.email, c.phone FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?", [id]); if (!o) throw http(404, "Order not found");
  const [items] = await pool.query("SELECT product_name, unit_price, qty, is_made_to_measure FROM order_items WHERE order_id = ?", [id]);
  const [steps] = await pool.query("SELECT status, note, created_at FROM order_status_history WHERE order_id = ? ORDER BY id", [id]);
  const [ship] = await pool.query("SELECT courier, tracking_no, status, is_manual FROM shipments WHERE order_id = ?", [id]);
  res.json({ order: o, items, history: steps, shipments: ship });
}));
router.post("/orders/:id/status", need, wrap(async (req, res) => {
  const id = Number(req.params.id);
  await withTransaction(conn => advanceOrder(conn, id, req.body.status, req.staff.id, req.body.note));
  await logAudit(req, "order.status", "order", id, { to: req.body.status }); await flushSafe(); res.json({ ok: true });
}));
router.post("/orders/:id/cancel", need, wrap(async (req, res) => {
  const id = Number(req.params.id); let refundId = null;
  await withTransaction(async conn => {
    const [[o]] = await conn.query("SELECT payment_status FROM orders WHERE id = ? FOR UPDATE", [id]); if (!o) throw http(404, "Order not found");
    await cancelOrder(conn, id, req.body.note || "Cancelled by staff", req.staff.id);                  // stock goes back
    if (o.payment_status === "paid") refundId = await refunds.planOrderRefund(conn, id, "Order cancelled", req.staff.id);   // and a paid order is refunded in full
  });
  if (refundId) await refunds.executeRefund(refundId);
  await logAudit(req, "order.cancel", "order", id); await flushSafe(); res.json({ ok: true, refund_id: refundId });
}));
router.post("/orders/:id/shipment", need, wrap(async (req, res) => {                                     // manual courier details (before/without the courier API)
  const id = Number(req.params.id), courier = String(req.body.courier || "").trim().slice(0, 40), no = String(req.body.tracking_no || "").trim().slice(0, 60);
  if (!courier || !no) throw http(400, "Enter the courier and tracking number");
  const [[s]] = await pool.query("SELECT id FROM shipments WHERE order_id = ?", [id]);
  if (s) await pool.query("UPDATE shipments SET courier = ?, tracking_no = ?, is_manual = 1 WHERE id = ?", [courier, no, s.id]);
  else await pool.query("INSERT INTO shipments (order_id, courier, tracking_no, status, is_manual) VALUES (?,?,?,'dispatched',1)", [id, courier, no]);
  await logAudit(req, "order.shipment", "order", id); res.json({ ok: true });
}));
// Book a shipment with the active courier (Shiprocket / Delhivery / simulated). Without an active courier, enter tracking by hand (route above).
router.post("/orders/:id/create-shipment", need, wrap(async (req, res) => {
  const id = Number(req.params.id), courier = shipping.active();
  if (!courier) throw http(501, "No courier service is switched on. Enter the courier and tracking number by hand instead.");
  const [[o]] = await pool.query("SELECT o.*, c.name, c.email, c.phone FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?", [id]); if (!o) throw http(404, "Order not found");
  if (!o.confirmed_at || ["cancelled", "delivered"].includes(o.status)) throw http(409, "Only confirmed, open orders can be shipped");
  const [[old]] = await pool.query("SELECT id FROM shipments WHERE order_id = ? AND tracking_no IS NOT NULL", [id]); if (old) throw http(409, "This order already has a shipment");
  const [items] = await pool.query("SELECT id, product_name, unit_price, qty FROM order_items WHERE order_id = ?", [id]);
  const st = await getSettings(pool), address = typeof o.address_snapshot === "string" ? JSON.parse(o.address_snapshot) : o.address_snapshot;
  const r = await courier.createShipment({ order: o, address, customer: { name: o.name, email: o.email, phone: o.phone }, items, settings: st.raw });   // external call: made outside any database transaction
  await pool.query("INSERT INTO shipments (order_id, courier, tracking_no, status, provider, is_manual) VALUES (?,?,?,'booked',?,0)", [id, r.courier, r.awb, courier.name]);
  const charge = Number(req.body.charge);                                                           // optional: the courier's charge, recorded as an expense
  if (charge > 0 && Math.abs(charge * 100 - Math.round(charge * 100)) < 1e-6) await pool.query("INSERT INTO expenses (category, description, amount, spent_on, created_by) VALUES ('courier', ?, ?, CURDATE(), ?)", [`Courier charge, order ${o.order_no}`, charge, req.staff.id]);
  await logAudit(req, "order.shipment.create", "order", id, { provider: courier.name }); res.status(201).json({ courier: r.courier, tracking_no: r.awb, simulated: !!courier.mock });
}));
router.post("/orders/:id/sync-shipment", need, wrap(async (req, res) => { const t = await syncShipment(Number(req.params.id), req.staff.id); await flushSafe(); res.json({ status: t.status, label: t.label, events: t.events.slice(0, 10) }); }));
// Online payments that need a person: late payments, duplicate payments, amount mismatches. Refunds for these come in Phase 8.
router.get("/payments/attention", need, wrap(async (req, res) => {
  const [rows] = await pool.query(`SELECT p.id, o.order_no, p.amount, p.status, p.created_at, JSON_UNQUOTE(JSON_EXTRACT(p.gateway_response, '$.flag')) AS flag
    FROM payments p JOIN orders o ON o.id = p.order_id WHERE JSON_EXTRACT(p.gateway_response, '$.flag') IS NOT NULL ORDER BY p.id DESC LIMIT 50`);
  res.json({ payments: rows });
}));
// What is switched on (never shows secrets)
router.get("/integrations", requireSuperAdmin, wrap(async (req, res) => {
  const pm = process.env.PAYMENTS_MODE || "off", sh = shipping.mode(), p = shipping.active(), problems = check(process.env);
  const [[sa]] = await pool.query("SELECT totp_enabled FROM users WHERE super_flag = 1"); if (sa && !sa.totp_enabled) problems.warnings.push("The Super Admin account does not use two-factor sign-in yet (turn it on from the dashboard).");
  res.json({ payments: { mode: pm, ready: pm === "mock" || (pm === "phonepe" && phonepe.configured()), env: pm === "phonepe" ? phonepe.env() : null },
    shipping: { mode: sh, ready: !!p, simulated: !!(p && p.mock) }, notifications: { mode: process.env.NOTIFY_MODE || "mock", whatsapp: require("../notify").mode("whatsapp"), push: require("../notify").mode("push") },
    webhookUrl: "/api/webhooks/phonepe", problems });
}));
router.get("/orders/:id/invoice", need, wrap(async (req, res) => { res.type("html").send(await renderInvoice(pool, Number(req.params.id), null)); }));

// ----- coupons (Super Admin) -----
router.get("/coupons", requireSuperAdmin, wrap(async (req, res) => { const [rows] = await pool.query("SELECT * FROM coupons ORDER BY id DESC"); res.json({ coupons: rows }); }));
router.post("/coupons", requireSuperAdmin, wrap(async (req, res) => {
  const b = req.body, code = String(b.code || "").trim().toUpperCase(), val = Number(b.discount_value);
  if (!/^[A-Z0-9]{3,30}$/.test(code)) throw http(400, "Code: 3-30 letters or numbers");
  if (!["percent", "flat"].includes(b.discount_type) || !(val > 0) || (b.discount_type === "percent" && val > 100)) throw http(400, "Enter a valid discount");
  try {
    const [r] = await pool.query("INSERT INTO coupons (code, discount_type, discount_value, min_order, max_uses, starts_at, ends_at) VALUES (?,?,?,?,?,?,?)",
      [code, b.discount_type, val, Number(b.min_order || 0), b.max_uses ? Number(b.max_uses) : null, b.starts_at || null, b.ends_at || null]);
    await logAudit(req, "coupon.create", "coupon", r.insertId); res.status(201).json({ id: r.insertId });
  } catch (e) { if (e.code === "ER_DUP_ENTRY") throw http(409, "That coupon code exists"); throw e; }
}));
router.patch("/coupons/:id", requireSuperAdmin, wrap(async (req, res) => { await pool.query("UPDATE coupons SET is_active = ? WHERE id = ?", [req.body.is_active ? 1 : 0, Number(req.params.id)]); res.json({ ok: true }); }));

// ----- gift vouchers (Super Admin): a code with a balance. Customers type it where they type a coupon; the balance goes down as it is used. -----
router.post("/vouchers", requireSuperAdmin, wrap(async (req, res) => {
  const [[on]] = await pool.query("SELECT setting_value AS v FROM settings WHERE setting_key = 'gift_vouchers_enabled'"); if (!on || on.v !== "1") throw http(409, "Gift vouchers are switched off (Settings: gift_vouchers_enabled)");
  const value = Number(req.body.value); if (!(value > 0 && value <= 100000) || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) throw http(400, "Enter a value between 1 and 100000");
  const ends = req.body.expires_at ? String(req.body.expires_at).replace("T", " ").padEnd(19, ":00") : null; if (ends && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ends)) throw http(400, "Invalid expiry date");
  const rnd = () => require("crypto").randomBytes(2).toString("hex").toUpperCase(), code = `GV-${rnd()}${rnd()}-${rnd()}${rnd()}`;
  const [r] = await pool.query("INSERT INTO coupons (code, discount_type, discount_value, balance, kind, ends_at) VALUES (?, 'flat', ?, ?, 'voucher', ?)", [code, value, value, ends]);
  await logAudit(req, "voucher.issue", "coupon", r.insertId, { value }); res.status(201).json({ id: r.insertId, code });
}));
// ----- scheduled sales (Super Admin): a percentage off for a period, for the whole shop or one category -----
router.get("/campaigns", requireSuperAdmin, wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT cp.id, cp.name, cp.discount_percent, cp.starts_at, cp.ends_at, cp.is_active, c.name AS category FROM campaigns cp LEFT JOIN categories c ON c.id = cp.category_id ORDER BY cp.id DESC LIMIT 100");
  res.json({ campaigns: rows });
}));
router.post("/campaigns", requireSuperAdmin, wrap(async (req, res) => {
  const c = checkCampaign(req.body), cat = req.body.category_id ? Number(req.body.category_id) : null;
  const [r] = await pool.query("INSERT INTO campaigns (name, discount_percent, category_id, starts_at, ends_at, created_by) VALUES (?,?,?,?,?,?)", [c.name, c.percent, cat, c.starts, c.ends, req.staff.id]);
  await logAudit(req, "campaign.create", "campaign", r.insertId, { percent: c.percent }); res.status(201).json({ id: r.insertId });
}));
router.patch("/campaigns/:id", requireSuperAdmin, wrap(async (req, res) => { await pool.query("UPDATE campaigns SET is_active = ? WHERE id = ?", [req.body.is_active ? 1 : 0, Number(req.params.id)]); await logAudit(req, "campaign.toggle", "campaign", Number(req.params.id)); res.json({ ok: true }); }));
router.delete("/campaigns/:id", requireSuperAdmin, wrap(async (req, res) => { await pool.query("DELETE FROM campaigns WHERE id = ?", [Number(req.params.id)]); await logAudit(req, "campaign.delete", "campaign", Number(req.params.id)); res.json({ ok: true }); }));

// ----- business settings (Super Admin): delivery charge, COD switch, tax mode, business details for invoices -----
const NUMERIC = ["referral_reward_referrer", "referral_reward_referee", "gateway_fee_percent", "delivery_charge", "free_delivery_above", "reservation_minutes", "return_window_days", "default_weight_kg", "default_length_cm", "default_breadth_cm", "default_height_cm"], FLAGS = ["referral_enabled", "gift_vouchers_enabled", "online_payments_enabled", "cod_enabled", "prices_include_tax", "payroll_leave_paid", "mtm_return_allowed"];
const TEXT = ["business_name", "business_gstin", "business_address", "business_state", "pickup_pincode", "pickup_location_name", "policy_return", "policy_mtm"];
router.get("/settings", requireSuperAdmin, wrap(async (req, res) => { const [rows] = await pool.query("SELECT setting_key, setting_value FROM settings ORDER BY setting_key"); res.json({ settings: rows }); }));
router.patch("/settings", requireSuperAdmin, wrap(async (req, res) => {
  const k = req.body.key, v = String(req.body.value ?? "").trim();
  if (NUMERIC.includes(k)) { if (!(Number(v) >= 0)) throw http(400, "Enter a number, 0 or more"); }
  else if (FLAGS.includes(k)) { if (!["0", "1"].includes(v)) throw http(400, "Use 0 or 1"); }
  else if (k === "shipping_provider") { if (!["", "mock", "shiprocket", "delhivery", "off"].includes(v)) throw http(400, "Choose mock, shiprocket, delhivery, off, or leave empty to use the server setting"); }
  else if (TEXT.includes(k)) { if (v.length > 2000) throw http(400, "Too long (2000 characters at most)"); }
  else throw http(400, "Unknown setting");
  await pool.query("INSERT INTO settings (setting_key, setting_value) VALUES (?,?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)", [k, v]);
  require("../runtime").invalidate(); await logAudit(req, "settings.update", "setting", null, { key: k }); res.json({ ok: true });
}));
module.exports = router;
