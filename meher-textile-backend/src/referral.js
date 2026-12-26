// referral.js — "refer a friend". A customer shares a code; a new customer enters it at sign-up; when that new customer's FIRST order is DELIVERED,
// both get a single-use coupon. Amounts and the on/off switch are settings. One reward per referred customer (database-enforced).
const crypto = require("crypto");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";                           // no 0/O/1/I: easy to read out loud
const makeCode = (bytes = crypto.randomBytes(8)) => "R" + [...bytes].slice(0, 7).map(b => ALPHABET[b % ALPHABET.length]).join("");
const validCode = c => /^R[A-HJ-NP-Z2-9]{7}$/.test(String(c || "").toUpperCase());

async function ensureCode(db, customerId) {
  const [[c]] = await db.query("SELECT referral_code FROM customers WHERE id = ?", [customerId]); if (c && c.referral_code) return c.referral_code;
  for (let i = 0; i < 5; i++) {                                                   // a clash is very unlikely; retry a few times
    const code = makeCode();
    try { await db.query("UPDATE customers SET referral_code = ? WHERE id = ? AND referral_code IS NULL", [code, customerId]); const [[r]] = await db.query("SELECT referral_code FROM customers WHERE id = ?", [customerId]); if (r.referral_code) return r.referral_code; }
    catch (e) { if (e.code !== "ER_DUP_ENTRY") throw e; }
  }
  throw new Error("Could not create a referral code");
}
// Called inside the transaction that marks an order delivered
async function rewardIfFirst(conn, customerId, orderId) {
  const { enqueue } = require("./notifications");                                 // loaded here so the pure helpers above can be tested without a database
  const [rows] = await conn.query("SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key IN ('referral_enabled','referral_reward_referrer','referral_reward_referee')");
  const s = Object.fromEntries(rows.map(r => [r.k, r.v])); if (s.referral_enabled !== "1") return;
  const [[c]] = await conn.query("SELECT referred_by FROM customers WHERE id = ?", [customerId]); if (!c || !c.referred_by) return;
  const [[d]] = await conn.query("SELECT COUNT(*) AS n FROM orders WHERE customer_id = ? AND status = 'delivered'", [customerId]); if (d.n !== 1) return;   // only the FIRST delivered order
  const amounts = [Number(s.referral_reward_referrer), Number(s.referral_reward_referee)]; if (!(amounts[0] > 0) && !(amounts[1] > 0)) return;
  const make = async (owner, amount) => {
    if (!(amount > 0)) return null;
    const [r] = await conn.query("INSERT INTO coupons (code, discount_type, discount_value, min_order, max_uses, ends_at, customer_id) VALUES (?, 'flat', ?, 0, 1, DATE_ADD(NOW(), INTERVAL 90 DAY), ?)", ["REF" + crypto.randomBytes(4).toString("hex").toUpperCase(), amount, owner]);
    const [[row]] = await conn.query("SELECT code FROM coupons WHERE id = ?", [r.insertId]); await enqueue(conn, owner, "referral_reward", { code: row.code, amount }); return r.insertId;
  };
  const [ins] = await conn.query("INSERT IGNORE INTO referral_rewards (referrer_id, referee_id, order_id) VALUES (?,?,?)", [c.referred_by, customerId, orderId]);
  if (!ins.affectedRows) return;                                                  // already rewarded
  const a = await make(c.referred_by, amounts[0]), b = await make(customerId, amounts[1]);
  await conn.query("UPDATE referral_rewards SET referrer_coupon_id = ?, referee_coupon_id = ? WHERE id = ?", [a, b, ins.insertId]);
}
module.exports = { makeCode, validCode, ensureCode, rewardIfFirst };
