// runtime.js — settings the Super Admin can change WITHOUT a redeploy (which courier is used, online payment on/off, estimated gateway fee).
// Read from the database at most every 30 seconds and kept in memory, so ordinary code can read them without waiting.
let cache = { at: 0, v: {} };
const KEYS = ["shipping_provider", "online_payments_enabled", "gateway_fee_percent"];
async function refresh(pool) {
  if (Date.now() - cache.at < 30_000) return;
  const [rows] = await pool.query("SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key IN (?)", [KEYS]);
  cache = { at: Date.now(), v: Object.fromEntries(rows.map(r => [r.k, r.v])) };
}
const get = (key, fallback) => (cache.v[key] === undefined || cache.v[key] === null ? fallback : cache.v[key]);
const invalidate = () => { cache.at = 0; };
module.exports = { refresh, get, invalidate };
