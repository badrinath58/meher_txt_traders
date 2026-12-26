// routes/me.js — everything a signed-in customer can do with HER OWN data. Every query filters by req.customer.id,
// so one customer can never read or change another customer's account, bag or orders.
const express = require("express"), bcrypt = require("bcryptjs");
const { pool, withTransaction } = require("../db");
const { wrap } = require("../auth");
const { http } = require("../stockmath");
const { emailOk, phoneOk, passwordProblem } = require("../validate");
const { loadCartLines, cancelOrder } = require("../orderflow");
const { CUSTOMER_CANCEL } = require("../checkout");
const { renderInvoice } = require("../invoice");
const shipping = require("../shipping");
const R = require("../returns");
const refunds = require("../refunds");
const { enqueue, flushSafe } = require("../notifications");
const { effective } = require("../pricing");
const rateLimit = require("express-rate-limit");
const referral = require("../referral");
const { storageReady, signUpload, checkUpload } = require("../storage");
const { httpsUrlOk } = require("../validate");
const { issueOtp } = require("./auth");
const router = express.Router();
const me = req => req.customer.id;
const DATE_OK = /^\d{6}$/;

// ----- profile, contacts, consents, password -----
router.get("/profile", wrap(async (req, res) => {
  const [[c]] = await pool.query("SELECT name, email, phone, email_verified, phone_verified, consent_marketing, consent_price_alerts, pref_email, pref_sms, pref_whatsapp, pref_push FROM customers WHERE id = ?", [me(req)]); res.json(c);
}));
router.patch("/profile", wrap(async (req, res) => {
  const b = req.body;
  if (b.name !== undefined) { if (String(b.name).trim().length < 2) throw http(400, "Enter your name"); await pool.query("UPDATE customers SET name = ? WHERE id = ?", [String(b.name).trim().slice(0, 100), me(req)]); }
  if (b.marketing !== undefined) await pool.query("UPDATE customers SET consent_marketing = ? WHERE id = ?", [b.marketing ? 1 : 0, me(req)]);
  if (b.channels) await pool.query("UPDATE customers SET pref_email = ?, pref_sms = ?, pref_whatsapp = ?, pref_push = ? WHERE id = ?", [b.channels.email ? 1 : 0, b.channels.sms ? 1 : 0, b.channels.whatsapp ? 1 : 0, b.channels.push ? 1 : 0, me(req)]);   // which channels we may use
  if (b.priceAlerts !== undefined) {                                         // alerts are sent ONLY to customers who opted in
    await pool.query("UPDATE customers SET consent_price_alerts = ? WHERE id = ?", [b.priceAlerts ? 1 : 0, me(req)]);
    if (!b.priceAlerts) await pool.query("UPDATE wishlists SET notify_back_in_stock = 0, notify_price_drop = 0 WHERE customer_id = ?", [me(req)]);
  }
  res.json({ ok: true });
}));
// Changing email/mobile: the new value is saved as UNVERIFIED and a code is sent to it. It counts only after the code is entered.
router.post("/change-contact", wrap(async (req, res) => {
  const kind = req.body.kind, value = String(req.body.value || "").trim().toLowerCase();
  if (kind === "email" ? !emailOk(value) : !(kind === "phone" && phoneOk(value))) throw http(400, "Enter a valid " + (kind === "phone" ? "10-digit mobile number" : "email address"));
  try { await pool.query(`UPDATE customers SET ${kind} = ?, ${kind}_verified = 0 WHERE id = ?`, [value, me(req)]); }       // column name chosen by our code
  catch (e) { if (e.code === "ER_DUP_ENTRY") throw http(409, "That is already used by another account"); throw e; }
  await issueOtp(value, "verify", kind === "email" ? "email" : "sms"); res.json({ message: "Enter the code we sent to verify it." });
}));
router.post("/password", wrap(async (req, res) => {
  const [[c]] = await pool.query("SELECT password_hash FROM customers WHERE id = ?", [me(req)]);
  if (!(await bcrypt.compare(String(req.body.current || ""), c.password_hash))) throw http(400, "Current password is wrong");
  const problem = passwordProblem(req.body.next); if (problem) throw http(400, problem);
  await pool.query("UPDATE customers SET password_hash = ? WHERE id = ?", [await bcrypt.hash(req.body.next, 12), me(req)]); res.json({ ok: true });
}));

// ----- saved addresses -----
router.get("/addresses", wrap(async (req, res) => { const [rows] = await pool.query("SELECT id, label, line1, line2, city, state, pincode, is_default FROM customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, id DESC", [me(req)]); res.json({ addresses: rows }); }));
router.post("/addresses", wrap(async (req, res) => {
  const b = req.body, f = k => String(b[k] || "").trim();
  if (f("line1").length < 3 || f("city").length < 2 || f("state").length < 2 || !DATE_OK.test(f("pincode"))) throw http(400, "Enter the address, city, state and a 6-digit PIN code");
  const [[n]] = await pool.query("SELECT COUNT(*) AS n FROM customer_addresses WHERE customer_id = ?", [me(req)]); if (n.n >= 10) throw http(400, "You can save up to 10 addresses");
  const id = await withTransaction(async conn => {
    const makeDefault = b.is_default || n.n === 0; if (makeDefault) await conn.query("UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ?", [me(req)]);
    const [r] = await conn.query("INSERT INTO customer_addresses (customer_id, label, line1, line2, city, state, pincode, is_default) VALUES (?,?,?,?,?,?,?,?)", [me(req), f("label").slice(0, 40) || null, f("line1"), f("line2") || null, f("city"), f("state"), f("pincode"), makeDefault ? 1 : 0]);
    return r.insertId;
  });
  res.status(201).json({ id });
}));
router.delete("/addresses/:id", wrap(async (req, res) => { await pool.query("DELETE FROM customer_addresses WHERE id = ? AND customer_id = ?", [Number(req.params.id), me(req)]); res.json({ ok: true }); }));

// ----- saved measurements (several profiles) -----
const FITS = ["Slim", "Regular", "Relaxed"];
function cleanMeasurements(md) {                               // used for the bag and for saved profiles
  const m = md && md.measurements, keys = m ? Object.keys(m) : [];
  if (!keys.length || keys.length > 15) throw http(400, "Enter your measurements");
  const out = {};
  for (const k of keys) { const v = Number(m[k]); if (!/^[A-Za-z ]{2,30}$/.test(k) || !(v >= 1 && v <= 100)) throw http(400, "Measurements must be numbers between 1 and 100 inches"); out[k] = v; }
  const photos = Array.isArray(md.photos) ? md.photos.slice(0, 3) : [];                         // optional reference photos, uploaded through the site
  if (!photos.every(u => httpsUrlOk(u) && (!process.env.S3_PUBLIC_URL || u.startsWith(process.env.S3_PUBLIC_URL)))) throw http(400, "Photos must be uploaded through the site");
  return { measurements: out, fit: FITS.includes(md.fit) ? md.fit : "Regular", notes: String(md.notes || "").slice(0, 500), photos };
}
router.get("/measurements", wrap(async (req, res) => { const [rows] = await pool.query("SELECT id, profile_name, garment_type, data, fit FROM customer_measurements WHERE customer_id = ? ORDER BY id DESC", [me(req)]); res.json({ profiles: rows }); }));
router.post("/measurements", wrap(async (req, res) => {
  const name = String(req.body.profile_name || "").trim(); if (name.length < 2 || !["top", "bottom"].includes(req.body.garment_type)) throw http(400, "Enter a profile name and garment type");
  const d = cleanMeasurements({ measurements: req.body.measurements, fit: req.body.fit });
  const [r] = await pool.query("INSERT INTO customer_measurements (customer_id, profile_name, garment_type, data, fit) VALUES (?,?,?,?,?)", [me(req), name.slice(0, 60), req.body.garment_type, JSON.stringify(d.measurements), d.fit]); res.status(201).json({ id: r.insertId });
}));
router.delete("/measurements/:id", wrap(async (req, res) => { await pool.query("DELETE FROM customer_measurements WHERE id = ? AND customer_id = ?", [Number(req.params.id), me(req)]); res.json({ ok: true }); }));

// ----- wishlist -----
router.get("/wishlist", wrap(async (req, res) => {
  const [rows] = await pool.query(`SELECT p.id, p.name, ${effective("p.selling_price", "p.category_id")} AS price, p.mrp, w.notify_back_in_stock, w.notify_price_drop,
      (SELECT COALESCE(SUM(i.quantity - i.reserved_qty),0) FROM product_variants v JOIN inventory i ON i.variant_id = v.id WHERE v.product_id = p.id) AS stock
      FROM wishlists w JOIN products p ON p.id = w.product_id WHERE w.customer_id = ? AND p.is_active = 1 ORDER BY w.id DESC`, [me(req)]); res.json({ items: rows });
}));
// In-stock variants of a wishlist product (the page uses this for "Move to bag": one choice moves straight away, several send you to pick a size)
router.get("/wishlist/:productId/variants", wrap(async (req, res) => {
  const [rows] = await pool.query(`SELECT v.id, v.color, v.size, (i.quantity - i.reserved_qty) AS stock FROM wishlists w JOIN product_variants v ON v.product_id = w.product_id AND v.is_active = 1
      JOIN inventory i ON i.variant_id = v.id WHERE w.customer_id = ? AND w.product_id = ? AND i.quantity - i.reserved_qty > 0 ORDER BY v.id`, [me(req), Number(req.params.productId)]);
  res.json({ variants: rows });
}));
router.post("/wishlist/:productId", wrap(async (req, res) => { await pool.query("INSERT IGNORE INTO wishlists (customer_id, product_id) VALUES (?,?)", [me(req), Number(req.params.productId)]); res.status(201).json({ ok: true }); }));
router.delete("/wishlist/:productId", wrap(async (req, res) => { await pool.query("DELETE FROM wishlists WHERE customer_id = ? AND product_id = ?", [me(req), Number(req.params.productId)]); res.json({ ok: true }); }));
router.patch("/wishlist/:productId/alerts", wrap(async (req, res) => {
  const [[c]] = await pool.query("SELECT consent_price_alerts FROM customers WHERE id = ?", [me(req)]);
  if ((req.body.backInStock || req.body.priceDrop) && !c.consent_price_alerts) throw http(403, "Turn on price and stock alerts in your profile first");
  await pool.query("UPDATE wishlists SET notify_back_in_stock = ?, notify_price_drop = ? WHERE customer_id = ? AND product_id = ?", [req.body.backInStock ? 1 : 0, req.body.priceDrop ? 1 : 0, me(req), Number(req.params.productId)]); res.json({ ok: true });
}));

// ----- bag (saved in the database for signed-in customers) -----
router.get("/cart", wrap(async (req, res) => {
  const lines = await loadCartLines(pool, me(req));
  res.json({ items: lines.map(l => ({ id: l.cart_item_id, product_id: l.product_id, name: l.product_name, color: l.color, size: l.size, price: l.price, mrp: l.mrp, qty: l.qty, mtm: l.mtm, available: l.mtm ? null : l.available, problems: l.problems })),
    subtotal: Math.round(lines.reduce((s, l) => s + l.price * l.qty, 0) * 100) / 100 });
}));
router.post("/cart", wrap(async (req, res) => {
  const vid = Number(req.body.variant_id), qty = Number(req.body.qty || 1), mtm = !!req.body.mtm;
  if (!Number.isInteger(vid) || !Number.isInteger(qty) || qty < 1 || qty > 20) throw http(400, "Choose a size and a quantity from 1 to 20");
  const [[v]] = await pool.query("SELECT p.is_active AS pa, v.is_active AS va, (i.quantity - i.reserved_qty) AS available FROM product_variants v JOIN products p ON p.id = v.product_id JOIN inventory i ON i.variant_id = v.id WHERE v.id = ?", [vid]);
  if (!v || !v.pa || !v.va) throw http(404, "This item is not available");
  let md = null;
  if (mtm) {
    let src = req.body.measurement_data;
    if (req.body.measurement_id) { const [[p]] = await pool.query("SELECT data, fit FROM customer_measurements WHERE id = ? AND customer_id = ?", [Number(req.body.measurement_id), me(req)]); if (!p) throw http(404, "Measurement profile not found"); src = { measurements: typeof p.data === "string" ? JSON.parse(p.data) : p.data, fit: p.fit, notes: req.body.notes }; }
    md = cleanMeasurements(src);
  }
  await withTransaction(async conn => {
    await conn.query("INSERT IGNORE INTO carts (customer_id) VALUES (?)", [me(req)]);
    const [[c]] = await conn.query("SELECT id FROM carts WHERE customer_id = ?", [me(req)]);
    const [[ex]] = await conn.query("SELECT id, qty FROM cart_items WHERE cart_id = ? AND variant_id = ? AND is_made_to_measure = ?", [c.id, vid, mtm ? 1 : 0]);
    const total = (ex ? ex.qty : 0) + qty; if (!mtm && total > v.available) throw http(409, v.available > 0 ? `Only ${v.available} available` : "This item is out of stock");
    if (ex) await conn.query("UPDATE cart_items SET qty = ?, measurement_data = COALESCE(?, measurement_data) WHERE id = ? AND cart_id = ?", [total, md ? JSON.stringify(md) : null, ex.id, c.id]);   // always limited to MY bag
    else await conn.query("INSERT INTO cart_items (cart_id, variant_id, qty, is_made_to_measure, measurement_data) VALUES (?,?,?,?,?)", [c.id, vid, qty, mtm ? 1 : 0, md ? JSON.stringify(md) : null]);
  });
  res.status(201).json({ ok: true });
}));
router.patch("/cart/:id", wrap(async (req, res) => {
  const qty = Number(req.body.qty); if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw http(400, "Quantity must be from 1 to 20");
  const [[row]] = await pool.query("SELECT ci.is_made_to_measure AS mtm, (i.quantity - i.reserved_qty) AS available FROM cart_items ci JOIN carts c ON c.id = ci.cart_id JOIN inventory i ON i.variant_id = ci.variant_id WHERE ci.id = ? AND c.customer_id = ?", [Number(req.params.id), me(req)]);
  if (!row) throw http(404, "Item not found"); if (!row.mtm && qty > row.available) throw http(409, `Only ${row.available} available`);
  await pool.query("UPDATE cart_items ci JOIN carts c ON c.id = ci.cart_id SET ci.qty = ? WHERE ci.id = ? AND c.customer_id = ?", [qty, Number(req.params.id), me(req)]); res.json({ ok: true });
}));
router.delete("/cart/:id", wrap(async (req, res) => { await pool.query("DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE ci.id = ? AND c.customer_id = ?", [Number(req.params.id), me(req)]); res.json({ ok: true }); }));

// ----- coupons, notifications, payments -----
router.get("/coupons", wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT code, discount_type, discount_value, min_order, ends_at FROM coupons WHERE is_active = 1 AND kind = 'coupon' AND (customer_id IS NULL OR customer_id = ?) AND (starts_at IS NULL OR starts_at <= NOW()) AND (ends_at IS NULL OR ends_at >= NOW()) AND (max_uses IS NULL OR used_count < max_uses)", [me(req)]); res.json({ coupons: rows });
}));
router.get("/notifications", wrap(async (req, res) => { const [rows] = await pool.query("SELECT id, title, body, is_read, created_at FROM notifications WHERE customer_id = ? ORDER BY id DESC LIMIT 50", [me(req)]); res.json({ notifications: rows }); }));
router.post("/notifications/read", wrap(async (req, res) => { await pool.query("UPDATE notifications SET is_read = 1 WHERE customer_id = ?", [me(req)]); res.json({ ok: true }); }));
router.get("/payments", wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT p.id, o.order_no, p.gateway, p.amount, p.status, p.is_mock, p.created_at FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.customer_id = ? ORDER BY p.id DESC LIMIT 100", [me(req)]); res.json({ payments: rows });
}));

// ----- orders -----
router.get("/orders", wrap(async (req, res) => {
  const view = req.query.view, where = view === "active" ? "AND status NOT IN ('delivered','cancelled')" : view === "cancelled" ? "AND status = 'cancelled'" : "";
  const [rows] = await pool.query(`SELECT id, order_no, status, payment_status, payment_method, total, created_at FROM orders WHERE customer_id = ? ${where} ORDER BY id DESC LIMIT 100`, [me(req)]); res.json({ orders: rows });
}));
router.get("/orders/:id", wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[o]] = await pool.query("SELECT id, order_no, status, payment_status, payment_method, subtotal, discount, delivery_charge, tax, total, confirmed_at, created_at FROM orders WHERE id = ? AND customer_id = ?", [id, me(req)]);
  if (!o) throw http(404, "Order not found");
  const [items] = await pool.query("SELECT id, product_name, unit_price, qty, is_made_to_measure FROM order_items WHERE order_id = ?", [id]);
  const [steps] = await pool.query("SELECT status, note, created_at FROM order_status_history WHERE order_id = ? ORDER BY id", [id]);
  const [ship] = await pool.query("SELECT courier, tracking_no, status FROM shipments WHERE order_id = ?", [id]);
  res.json({ order: o, items, history: steps, shipments: ship });
}));
router.post("/orders/:id/cancel", wrap(async (req, res) => {
  const id = Number(req.params.id); let refundId = null;
  await withTransaction(async conn => {
    const [[o]] = await conn.query("SELECT status, payment_status FROM orders WHERE id = ? AND customer_id = ? FOR UPDATE", [id, me(req)]); if (!o) throw http(404, "Order not found");
    if (!CUSTOMER_CANCEL.includes(o.status)) throw http(409, "This order can no longer be cancelled");
    await cancelOrder(conn, id, "Cancelled by customer");                                     // stock goes back
    if (o.payment_status === "paid") refundId = await refunds.planOrderRefund(conn, id, "Order cancelled by customer", null);   // paid orders are refunded in full
  });
  if (refundId) await refunds.executeRefund(refundId);
  await flushSafe(); res.json({ ok: true, refund: !!refundId });
}));
router.get("/orders/:id/tracking", wrap(async (req, res) => {            // live courier events (if a courier service is on), else what staff entered
  const id = Number(req.params.id);
  const [[o]] = await pool.query("SELECT id FROM orders WHERE id = ? AND customer_id = ?", [id, me(req)]); if (!o) throw http(404, "Order not found");
  const [[s]] = await pool.query("SELECT courier, tracking_no, status, provider, last_event FROM shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1", [id]);
  if (!s) return res.json({ shipment: null, live: null });
  const p = s.provider && shipping.providerByName(s.provider); let live = null;
  if (p && p.configured() && s.tracking_no) { try { live = await p.track(s.tracking_no); } catch (e) { live = null; } }
  res.json({ shipment: { courier: s.courier, tracking_no: s.tracking_no, status: s.status, last_event: s.last_event }, live: live && { status: live.status, label: live.label, events: live.events.slice(0, 15), simulated: !!p.mock } });
}));
router.get("/orders/:id/invoice", wrap(async (req, res) => { res.type("html").send(await renderInvoice(pool, Number(req.params.id), me(req))); }));

// ----- returns, replacements and refunds -----
router.get("/returns", wrap(async (req, res) => {
  const [rows] = await pool.query(`SELECT r.id, r.kind, r.qty, r.reason, r.status, r.admin_note, r.pickup_date, r.created_at, o.order_no, oi.product_name,
      (SELECT status FROM refunds f WHERE f.return_id = r.id ORDER BY f.id DESC LIMIT 1) AS refund_status, (SELECT amount FROM refunds f WHERE f.return_id = r.id ORDER BY f.id DESC LIMIT 1) AS refund_amount
      FROM returns r JOIN order_items oi ON oi.id = r.order_item_id JOIN orders o ON o.id = oi.order_id WHERE r.customer_id = ? ORDER BY r.id DESC LIMIT 100`, [me(req)]);
  res.json({ returns: rows });
}));
router.post("/returns", wrap(async (req, res) => {
  const b = req.body, itemId = Number(b.order_item_id), qty = Number(b.qty || 1);
  const photos = Array.isArray(b.photo_urls) ? b.photo_urls.slice(0, 3) : [];
  if (!photos.every(u => httpsUrlOk(u) && (!process.env.S3_PUBLIC_URL || u.startsWith(process.env.S3_PUBLIC_URL)))) throw http(400, "Photos must be uploaded through the site");   // no random web addresses
  const id = await withTransaction(async conn => {
    const [[it]] = await conn.query(`SELECT oi.id, oi.qty, oi.is_made_to_measure, o.id AS order_id, o.order_no, o.status, (SELECT p.is_digital FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = oi.variant_id) AS digital FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.id = ? AND o.customer_id = ? FOR UPDATE`, [itemId, me(req)]);
    if (!it) throw http(404, "Item not found");
    if (it.digital) throw http(409, "Gift vouchers cannot be returned. Contact us if something went wrong.");                                                // someone else's item looks the same as a missing one
    const [[dl]] = await conn.query("SELECT MAX(created_at) AS at FROM order_status_history WHERE order_id = ? AND status = 'delivered'", [it.order_id]);
    const [[used]] = await conn.query("SELECT COALESCE(SUM(qty), 0) AS n FROM returns WHERE order_item_id = ? AND status <> 'rejected'", [itemId]);
    const [set] = await conn.query("SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key IN ('return_window_days','mtm_return_allowed')"); const s = Object.fromEntries(set.map(r => [r.k, r.v]));
    R.checkEligibility({ orderStatus: it.status, deliveredAt: dl.at, item: { qty: it.qty, alreadyRequested: Number(used.n), isMadeToMeasure: !!it.is_made_to_measure }, qty, reason: b.reason, kind: b.kind,
      windowDays: Number(s.return_window_days || 7), mtmAllowed: s.mtm_return_allowed === "1" });
    const [r] = await conn.query("INSERT INTO returns (order_item_id, customer_id, kind, qty, reason, description, photo_urls) VALUES (?,?,?,?,?,?,?)",
      [itemId, me(req), b.kind, qty, b.reason, String(b.description || "").slice(0, 1000) || null, photos.length ? JSON.stringify(photos) : null]);
    await enqueue(conn, me(req), "return_update", { orderNo: it.order_no, kind: b.kind, status: "submitted" });
    return r.insertId;
  });
  await flushSafe(); res.status(201).json({ id });
}));
router.post("/uploads/sign", wrap(async (req, res) => {                                       // customers may upload return photos only (images, 5 MB)
  checkUpload(req.body.contentType, Number(req.body.size));
  if (!storageReady()) throw http(501, "Photo upload is not available yet");
  res.json(await signUpload(req.body.contentType, Number(req.body.size), req.body.folder === "tailoring" ? "tailoring" : "returns"));   // return photos or made-to-measure reference photos only
}));

// ----- gift voucher balance (rate-limited so codes cannot be guessed) -----
router.get("/voucher", rateLimit({ windowMs: 15 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false, message: { error: "Too many tries. Please wait a few minutes." } }), wrap(async (req, res) => {
  const [[on]] = await pool.query("SELECT setting_value AS v FROM settings WHERE setting_key = 'gift_vouchers_enabled'");
  const [[v]] = on && on.v === "1" ? await pool.query("SELECT balance, ends_at FROM coupons WHERE code = ? AND kind = 'voucher' AND is_active = 1", [String(req.query.code || "").trim().toUpperCase()]) : [[null]];
  if (!v) throw http(404, "Gift voucher not found"); res.json({ balance: Number(v.balance), ends_at: v.ends_at });
}));
// ----- refer a friend -----
router.get("/referral", wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key IN ('referral_enabled','referral_reward_referrer','referral_reward_referee')"), s = Object.fromEntries(rows.map(r => [r.k, r.v]));
  if (s.referral_enabled !== "1") return res.json({ enabled: false });
  const [friends] = await pool.query("SELECT SUBSTRING_INDEX(cu.name, ' ', 1) AS friend, rr.created_at FROM referral_rewards rr JOIN customers cu ON cu.id = rr.referee_id WHERE rr.referrer_id = ? ORDER BY rr.id DESC LIMIT 50", [me(req)]);
  res.json({ enabled: true, code: await referral.ensureCode(pool, me(req)), referrerReward: Number(s.referral_reward_referrer), refereeReward: Number(s.referral_reward_referee), rewarded: friends });
}));
// ----- browser notifications: this browser allows / stops them -----
router.post("/push/subscribe", wrap(async (req, res) => {
  const s = req.body || {}, k = s.keys || {};
  if (!httpsUrlOk(s.endpoint) || String(s.endpoint).length > 1000 || !k.p256dh || !k.auth || String(k.p256dh).length > 200 || String(k.auth).length > 100) throw http(400, "Invalid subscription");
  await pool.query("INSERT INTO push_subscriptions (customer_id, endpoint, endpoint_hash, p256dh, auth) VALUES (?,?,SHA2(?, 256),?,?) ON DUPLICATE KEY UPDATE customer_id = VALUES(customer_id), p256dh = VALUES(p256dh), auth = VALUES(auth)", [me(req), s.endpoint, s.endpoint, k.p256dh, k.auth]);
  res.status(201).json({ ok: true });
}));
router.delete("/push", wrap(async (req, res) => { await pool.query("DELETE FROM push_subscriptions WHERE customer_id = ? AND endpoint_hash = SHA2(?, 256)", [me(req), String((req.body || {}).endpoint || "")]); res.json({ ok: true }); }));

// ----- product reviews: only customers who RECEIVED the product can review it; reviews wait for staff approval -----
router.post("/reviews", wrap(async (req, res) => {
  const productId = Number(req.body.product_id), rating = Number(req.body.rating), body = String(req.body.body || "").trim().slice(0, 1000);
  if (!Number.isInteger(productId) || !Number.isInteger(rating) || rating < 1 || rating > 5) throw http(400, "Choose a rating from 1 to 5 stars");
  const [[bought]] = await pool.query(`SELECT oi.id FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN product_variants v ON v.id = oi.variant_id
      WHERE o.customer_id = ? AND v.product_id = ? AND o.status = 'delivered' LIMIT 1`, [me(req), productId]);
  if (!bought) throw http(403, "Only customers who received this product can review it");
  try { await pool.query("INSERT INTO product_reviews (product_id, customer_id, order_item_id, rating, body) VALUES (?,?,?,?,?)", [productId, me(req), bought.id, rating, body || null]); }
  catch (e) { if (e.code === "ER_DUP_ENTRY") throw http(409, "You have already reviewed this product"); throw e; }
  res.status(201).json({ message: "Thank you! Your review will appear after it is approved." });
}));
module.exports = router;
