// notifications.js — in-app notifications + the message outbox. enqueue() runs INSIDE the caller's transaction (so a message exists only if
// the action really happened); flush() sends queued messages AFTER the transaction (no outside calls while database rows are locked).
const { pool } = require("./db");
const { allowed, channelsFor, render, CATEGORY } = require("./notifyrules");
const { mode, deliver } = require("./notify");

async function enqueue(db, customerId, event, vars) {
  const [[c]] = await db.query("SELECT (SELECT COUNT(*) FROM push_subscriptions ps WHERE ps.customer_id = customers.id) AS push_count, email, phone, email_verified, phone_verified, pref_email, pref_sms, pref_whatsapp, consent_marketing, consent_price_alerts FROM customers WHERE id = ? AND is_active = 1", [customerId]);
  if (!c || !allowed(event, c)) return;
  const { title, body } = render(event, vars);
  await db.query("INSERT INTO notifications (customer_id, channel, title, body) VALUES (?, 'in_app', ?, ?)", [customerId, title, body]);
  for (const ch of channelsFor(event, c).filter(x => mode(x) !== "off"))                 // channels switched off are not queued at all
    await db.query("INSERT INTO notification_outbox (customer_id, channel, to_address, subject, body, category) VALUES (?,?,?,?,?,?)", [customerId, ch, ch === "email" ? c.email : ch === "push" ? "cust:" + customerId : c.phone, title, body, CATEGORY[event]]);
}
// Send a few queued messages. A message is claimed by bumping its attempts counter, so two servers never send the same one twice.
async function flush(limit = 5) {
  const [rows] = await pool.query("SELECT id, channel, to_address, subject, body, attempts FROM notification_outbox WHERE status = 'pending' AND attempts < 3 ORDER BY id LIMIT ?", [limit]);
  let n = 0;
  for (const r of rows) {
    const [c] = await pool.query("UPDATE notification_outbox SET attempts = attempts + 1 WHERE id = ? AND status = 'pending' AND attempts = ?", [r.id, r.attempts]); if (!c.affectedRows) continue;
    try { const st = await deliver(r.channel, r.to_address, r.subject, r.body); await pool.query("UPDATE notification_outbox SET status = ?, sent_at = NOW(), error = NULL WHERE id = ?", [st, r.id]); n++; }
    catch (e) { await pool.query("UPDATE notification_outbox SET status = IF(attempts >= 3, 'failed', 'pending'), error = ? WHERE id = ?", [String(e.message).slice(0, 200), r.id]); }
  }
  return n;
}
// Used at the end of request handlers: never slows a response by more than 4 seconds and never breaks it.
const flushSafe = () => Promise.race([flush(5), new Promise(r => setTimeout(r, 4000))]).catch(e => console.error("message sending failed:", e.message));

// A variant went from sold out to available: tell wishlist customers who asked for back-in-stock alerts (at most once a day per product).
async function notifyBackInStock(db, variantId) {
  const [[v]] = await db.query("SELECT v.product_id, p.name FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?", [variantId]); if (!v) return;
  const [users] = await db.query(`SELECT w.customer_id FROM wishlists w WHERE w.product_id = ? AND w.notify_back_in_stock = 1 AND NOT EXISTS
      (SELECT 1 FROM notifications n WHERE n.customer_id = w.customer_id AND n.title = 'Back in stock' AND n.body LIKE CONCAT('%', ?, '%') AND n.created_at > DATE_SUB(NOW(), INTERVAL 1 DAY))`, [v.product_id, v.name]);
  for (const u of users) await enqueue(db, u.customer_id, "back_in_stock", { name: v.name });
}
async function notifyPriceDrop(db, productId, name, oldPrice, newPrice) {
  const [users] = await db.query("SELECT customer_id FROM wishlists WHERE product_id = ? AND notify_price_drop = 1", [productId]);
  for (const u of users) await enqueue(db, u.customer_id, "price_drop", { name, price: newPrice, oldPrice });
}
module.exports = { enqueue, flush, flushSafe, notifyBackInStock, notifyPriceDrop };
