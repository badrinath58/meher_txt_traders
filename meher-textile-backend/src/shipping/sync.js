// shipping/sync.js — pull the latest courier status into our database and move the order forward when the courier says so.
const { pool, withTransaction } = require("../db");
const { http } = require("../stockmath");
const { advanceOrder } = require("../orderflow");
const { providerByName } = require("./index");
const { ORDER_STATUS_FOR } = require("./common");

async function syncShipment(orderId, staffId) {
  const [[s]] = await pool.query("SELECT id, tracking_no, provider FROM shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1", [orderId]);
  if (!s || !s.tracking_no) throw http(404, "No shipment for this order");
  const p = providerByName(s.provider);
  if (!p || !p.configured()) throw http(409, "This shipment was entered by hand, or its courier is not switched on. Update the status manually.");
  const t = await p.track(s.tracking_no);
  const last = String(t.label || (t.events[0] && t.events[0].activity) || "").slice(0, 200);
  await pool.query("UPDATE shipments SET status = ?, last_event = ?, delivered_at = IF(? = 'delivered', NOW(), delivered_at) WHERE id = ?", [t.status, last, t.status, s.id]);
  const to = ORDER_STATUS_FOR[t.status];
  if (to) { try { await withTransaction(conn => advanceOrder(conn, orderId, to, staffId, "Courier update")); } catch (e) { if (e.status !== 409) throw e; } }   // 409 = already at/after that step
  return t;
}
module.exports = { syncShipment };
