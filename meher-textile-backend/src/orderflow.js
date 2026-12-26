// orderflow.js — the database side of checkout: stock reservation, order confirmation, cancellation, expiry.
// Rule: stock is RESERVED when an order is placed and DEDUCTED only when the order is confirmed (COD accepted or payment verified).
// Every function here runs inside a transaction passed in by the caller, and locks inventory rows with FOR UPDATE.
const { pool, withTransaction } = require("./db");
const { http } = require("./stockmath");
const { enqueue } = require("./notifications");
const { effective } = require("./pricing");
const { applyCoupon, deliveryFor, calcTotals, canAdvance } = require("./checkout");

async function getSettings(db) {
  const [rows] = await db.query("SELECT setting_key AS k, setting_value AS v FROM settings"); const s = Object.fromEntries(rows.map(r => [r.k, r.v]));
  return { charge: Number(s.delivery_charge || 0), freeAbove: Number(s.free_delivery_above || 0), codEnabled: s.cod_enabled === "1", inclusive: s.prices_include_tax !== "0",
    minutes: Number(s.reservation_minutes || 15), raw: s };
}
// The cart as the server sees it: live prices and live stock, never numbers sent by the browser.
async function loadCartLines(db, customerId) {
  const [rows] = await db.query(
    `SELECT ci.id AS cart_item_id, ci.variant_id, ci.qty, ci.is_made_to_measure AS mtm, ci.measurement_data, p.id AS product_id, p.name AS product_name, p.gst_rate,
            p.is_active AS p_active, p.is_digital AS digital, v.is_active AS v_active, v.sku, v.color, v.size, ${effective("COALESCE(v.price_override, p.selling_price)", "p.category_id")} AS price, p.mrp, (i.quantity - i.reserved_qty) AS available
       FROM carts c JOIN cart_items ci ON ci.cart_id = c.id JOIN product_variants v ON v.id = ci.variant_id JOIN products p ON p.id = v.product_id JOIN inventory i ON i.variant_id = v.id
      WHERE c.customer_id = ? ORDER BY ci.id`, [customerId]);
  return rows.map(r => {
    const mtm = !!r.mtm, problems = [];
    if (!r.p_active || !r.v_active) problems.push(`${r.product_name} is no longer available`);
    else if (!mtm && r.available < r.qty) problems.push(r.available > 0 ? `Only ${r.available} left of ${r.product_name} (${r.color}, ${r.size})` : `${r.product_name} (${r.color}, ${r.size}) is out of stock`);
    return { ...r, digital: !!r.digital, price: Number(r.price), mrp: Number(r.mrp), gstRate: r.gst_rate == null ? 0 : Number(r.gst_rate), mtm, problems,
      measurement_data: typeof r.measurement_data === "string" ? JSON.parse(r.measurement_data) : r.measurement_data };
  });
}
async function buildQuote(db, customerId, couponCode, forUpdate = false) {
  const lines = await loadCartLines(db, customerId); if (!lines.length) throw http(400, "Your bag is empty");
  const st = await getSettings(db), subtotal = lines.reduce((s, l) => s + l.price * l.qty, 0), digital = lines.some(l => l.digital), allDigital = lines.every(l => l.digital);
  let coupon = null, discount = 0;
  if (digital && st.raw.gift_vouchers_enabled !== "1") throw http(409, "Gift vouchers are not available right now");
  if (digital && couponCode) throw http(400, "Coupons and vouchers cannot be used to buy a gift voucher");
  if (couponCode) {
    const [[c]] = await db.query("SELECT * FROM coupons WHERE code = ?" + (forUpdate ? " FOR UPDATE" : ""), [String(couponCode).trim().toUpperCase()]);
    if (!c) throw http(400, "Coupon not found"); discount = applyCoupon(c, subtotal, new Date(), { customerId, vouchersEnabled: st.raw.gift_vouchers_enabled === "1" }); coupon = c;
  }
  const totals = calcTotals({ lines, discount, delivery: allDigital ? 0 : deliveryFor(subtotal - discount, st), inclusive: st.inclusive });
  return { totals, coupon, settings: st, problems: lines.flatMap(l => l.problems) };
}
// Reserve stock for ready-made items. Lines are locked in variant order so two shoppers cannot deadlock each other.
async function reserve(conn, orderId, customerId, lines, minutes) {
  const need = new Map(); lines.filter(l => !l.mtm).forEach(l => need.set(l.variant_id, (need.get(l.variant_id) || 0) + l.qty));
  for (const [variantId, qty] of [...need].sort((a, b) => a[0] - b[0])) {
    const [[row]] = await conn.query("SELECT quantity, reserved_qty FROM inventory WHERE variant_id = ? FOR UPDATE", [variantId]);
    if (!row || row.quantity - row.reserved_qty < qty) throw http(409, "Some items just sold out. Please review your bag.");   // overselling prevented here
    await conn.query("UPDATE inventory SET reserved_qty = reserved_qty + ? WHERE variant_id = ?", [qty, variantId]);
    await conn.query("INSERT INTO inventory_reservations (variant_id, customer_id, qty, order_id, expires_at) VALUES (?,?,?,?, DATE_ADD(NOW(), INTERVAL ? MINUTE))", [variantId, customerId, qty, orderId, minutes]);
  }
}
const history = (conn, orderId, status, note, by) => conn.query("INSERT INTO order_status_history (order_id, status, note, changed_by) VALUES (?,?,?,?)", [orderId, status, note, by || null]);

// Confirm an order: reserved stock becomes sold stock; made-to-measure items become production tasks. Safe to call twice (confirmed_at guard).
async function finalize(conn, orderId, { status, paymentStatus, note }) {
  const [[o]] = await conn.query("SELECT customer_id, confirmed_at, order_no, total FROM orders WHERE id = ? FOR UPDATE", [orderId]); if (!o) throw http(404, "Order not found");
  if (o.confirmed_at) return false;
  const [res] = await conn.query("SELECT id, variant_id, qty, status FROM inventory_reservations WHERE order_id = ? FOR UPDATE", [orderId]);
  const [[ready]] = await conn.query("SELECT COUNT(*) AS n FROM order_items WHERE order_id = ? AND is_made_to_measure = 0", [orderId]);
  const [[physical]] = await conn.query("SELECT COUNT(*) AS n FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id JOIN products p ON p.id = v.product_id WHERE oi.order_id = ? AND p.is_digital = 0", [orderId]);
  const active = res.filter(r => r.status === "active");
  if (ready.n > 0 && !active.length) throw http(409, "The stock reservation expired. Please place the order again.");
  for (const r of active) {
    await conn.query("UPDATE inventory SET quantity = quantity - ?, reserved_qty = reserved_qty - ? WHERE variant_id = ?", [r.qty, r.qty, r.variant_id]);
    await conn.query("UPDATE inventory_reservations SET status = 'converted' WHERE id = ?", [r.id]);
    await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, ref_type, ref_id, note) VALUES (?,'sale',?,'order',?,'Order confirmed')", [r.variant_id, -r.qty, orderId]);
  }
  const [mtm] = await conn.query("SELECT id, qty, product_name, measurement_data FROM order_items WHERE order_id = ? AND is_made_to_measure = 1", [orderId]);
  for (const it of mtm) {                                  // made-to-measure: a production task waits for a manager to assign a tailor
    const [t] = await conn.query("INSERT INTO tailor_assignments (production_code, order_item_id, garment_type, product_details, qty_required, measurements) VALUES (?,?,?,?,?,?)",
      ["TMP" + Date.now() + it.id, it.id, it.product_name, `Order item ${it.id}`, it.qty, it.measurement_data ? JSON.stringify(it.measurement_data) : null]);
    await conn.query("UPDATE tailor_assignments SET production_code = ? WHERE id = ?", ["PR-" + String(t.insertId).padStart(4, "0"), t.insertId]);
  }
  await conn.query("DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id JOIN order_items oi ON oi.variant_id = ci.variant_id AND oi.order_id = ? WHERE c.customer_id = ?", [orderId, o.customer_id]);
  // Gift vouchers bought in the shop: issue one voucher per unit (face value = the price paid), valid 12 months. A voucher-only order is complete at once.
  const [vouchers] = await conn.query("SELECT oi.unit_price, oi.qty FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id JOIN products p ON p.id = v.product_id WHERE oi.order_id = ? AND p.is_digital = 1", [orderId]), codes = [];
  for (const it of vouchers) for (let i = 0; i < it.qty; i++) {
    const rnd = () => require("crypto").randomBytes(2).toString("hex").toUpperCase(), code = `GV-${rnd()}${rnd()}-${rnd()}${rnd()}`;
    await conn.query("INSERT INTO coupons (code, discount_type, discount_value, balance, kind, ends_at) VALUES (?, 'flat', ?, ?, 'voucher', DATE_ADD(NOW(), INTERVAL 12 MONTH))", [code, it.unit_price, it.unit_price]); codes.push(code);
  }
  if (codes.length) await enqueue(conn, o.customer_id, "voucher_issued", { codes: codes.join(", ") });
  if (!physical.n) status = "delivered";                                         // nothing to ship
  await conn.query("UPDATE orders SET confirmed_at = NOW(), status = ?, payment_status = ? WHERE id = ?", [status, paymentStatus, orderId]);
  await history(conn, orderId, status, !physical.n ? "Gift voucher code sent" : note);
  await enqueue(conn, o.customer_id, "order_confirmed", { orderNo: o.order_no, total: o.total });
  if (paymentStatus === "paid") await enqueue(conn, o.customer_id, "payment_confirmed", { orderNo: o.order_no, amount: o.total });
  return true;
}
// Undo stock effects of an order: active reservations are released, already-sold stock is put back. Calling it again does nothing more.
async function releaseStock(conn, orderId, note) {
  const [res] = await conn.query("SELECT id, variant_id, qty, status FROM inventory_reservations WHERE order_id = ? AND status IN ('active','converted') FOR UPDATE", [orderId]);
  for (const r of res.sort((a, b) => a.variant_id - b.variant_id)) {
    if (r.status === "active") await conn.query("UPDATE inventory SET reserved_qty = reserved_qty - ? WHERE variant_id = ?", [r.qty, r.variant_id]);
    else {
      await conn.query("UPDATE inventory SET quantity = quantity + ? WHERE variant_id = ?", [r.qty, r.variant_id]);
      await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, ref_type, ref_id, note) VALUES (?,'release',?,'order',?,?)", [r.variant_id, r.qty, orderId, note]);
    }
    await conn.query("UPDATE inventory_reservations SET status = 'released' WHERE id = ?", [r.id]);
  }
  await restoreVoucher(conn, orderId);                                  // every cancel / failure / expiry path ends here
}
// A cancelled/failed/expired order gives its coupon back exactly ONCE (coupon_released guards against doing it twice):
// a gift voucher gets its balance back, an ordinary or referral coupon gets its use back (otherwise a failed payment would burn a single-use coupon).
async function restoreVoucher(conn, orderId) {
  const [u] = await conn.query("UPDATE orders SET coupon_released = 1 WHERE id = ? AND coupon_released = 0 AND coupon_id IS NOT NULL", [orderId]); if (!u.affectedRows) return;
  await conn.query("UPDATE coupons c JOIN orders o ON o.coupon_id = c.id SET c.balance = IF(c.kind = 'voucher', c.balance + o.discount, c.balance), c.used_count = IF(c.kind = 'voucher', c.used_count, GREATEST(c.used_count - 1, 0)) WHERE o.id = ?", [orderId]);
}
async function cancelOrder(conn, orderId, note, by) {
  const [[o]] = await conn.query("SELECT status FROM orders WHERE id = ? FOR UPDATE", [orderId]); if (!o) throw http(404, "Order not found");
  if (["cancelled", "delivered"].includes(o.status)) throw http(409, `This order is already ${o.status}`);
  await releaseStock(conn, orderId, note);
  // Made-to-measure tasks nobody has started are removed; started ones stay for a manager to decide.
  await conn.query("DELETE FROM tailor_assignments WHERE status = 'pending_assignment' AND order_item_id IN (SELECT id FROM order_items WHERE order_id = ?) AND NOT EXISTS (SELECT 1 FROM production_records r WHERE r.assignment_id = tailor_assignments.id)", [orderId]);
  await conn.query("UPDATE orders SET status = 'cancelled' WHERE id = ?", [orderId]); await history(conn, orderId, "cancelled", note, by);
}
// Orders waiting for online payment whose reservation timed out: release the stock and cancel them.
// Orders whose payment window is over: their stock reservation expired, or (for made-to-measure-only orders, which reserve nothing) they are an hour old.
const EXPIRED_ORDER_IDS = `SELECT order_id FROM inventory_reservations WHERE status = 'active' AND expires_at < NOW() AND order_id IS NOT NULL
  UNION SELECT id FROM orders WHERE status = 'placed' AND confirmed_at IS NULL AND payment_method = 'online' AND created_at < DATE_SUB(NOW(), INTERVAL 60 MINUTE)`;
async function releaseExpired() {
  const [rows] = await pool.query(EXPIRED_ORDER_IDS);
  for (const r of rows) await withTransaction(async conn => {
    const [[o]] = await conn.query("SELECT status, confirmed_at FROM orders WHERE id = ? FOR UPDATE", [r.order_id]);
    if (o && !o.confirmed_at && o.status === "placed") {
      await releaseStock(conn, r.order_id, "Payment window expired");
      await conn.query("UPDATE orders SET status = 'cancelled', payment_status = 'failed' WHERE id = ?", [r.order_id]); await history(conn, r.order_id, "cancelled", "Payment window expired");
    }
  });
  return rows.length;
}
// Move a confirmed order forward (used by staff, and by courier tracking updates). Cash-on-delivery orders become PAID when delivered.
async function advanceOrder(conn, id, to, by, note) {
  const [[o]] = await conn.query("SELECT status, payment_method, payment_status, total, customer_id, confirmed_at, order_no FROM orders WHERE id = ? FOR UPDATE", [id]); if (!o) throw http(404, "Order not found");
  if (!o.confirmed_at) throw http(409, "The order is not confirmed yet (waiting for payment)");
  if (!canAdvance(o.status, to)) throw http(409, `Cannot move from ${o.status} to ${to}`);
  await conn.query("UPDATE orders SET status = ? WHERE id = ?", [to, id]); await history(conn, id, to, note || null, by);
  if (to === "delivered" && o.payment_method === "cod" && o.payment_status === "pending") {
    await conn.query("UPDATE orders SET payment_status = 'paid' WHERE id = ?", [id]);
    await conn.query("INSERT INTO payments (order_id, gateway, merchant_txn_id, idempotency_key, amount, status) VALUES (?,'cod',?,?,?, 'success')", [id, `COD-${id}`, `cod-${id}`, o.total]);
  }
  await enqueue(conn, o.customer_id, "order_update", { orderNo: o.order_no, status: to });
  if (to === "delivered") await require("./referral").rewardIfFirst(conn, o.customer_id, id);          // referral reward after the FIRST delivered order
}
module.exports = { advanceOrder, EXPIRED_ORDER_IDS, getSettings, loadCartLines, buildQuote, reserve, finalize, releaseStock, cancelOrder, releaseExpired, history };
