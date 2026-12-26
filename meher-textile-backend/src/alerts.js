// alerts.js — "what needs attention" for staff (low stock, new orders, return requests, failed payments, unfinished refunds, tasks, dues).
// getAlerts(pool, ok): `ok(permission)` says which areas the person may see. The daily job uses the Super Admin's view to email a short summary.
async function getAlerts(pool, ok) {
  const out = [], n = async sql => Number(Object.values((await pool.query(sql))[0][0])[0]);
  const add = (cnt, level, text, link) => { if (cnt > 0) out.push({ level, text: text.replace("{n}", cnt), link }); };
  if (ok("stock.manage")) { add(await n("SELECT COUNT(*) FROM inventory WHERE quantity - reserved_qty <= 0"), "bad", "{n} product variants are out of stock", "manage.html");
    add(await n("SELECT COUNT(*) FROM inventory WHERE quantity - reserved_qty > 0 AND quantity - reserved_qty <= reorder_level"), "warn", "{n} product variants are running low", "manage.html"); }
  if (ok("customers.manage")) {
    add(await n("SELECT COUNT(*) FROM orders WHERE confirmed_at IS NOT NULL AND status IN ('placed','payment_confirmed')"), "info", "{n} new orders to process", "orders.html");
    add(await n("SELECT COUNT(*) FROM returns WHERE status IN ('submitted','under_review')"), "warn", "{n} return requests waiting", "returns.html");
    add(await n("SELECT COUNT(*) FROM payments WHERE status = 'failed' AND created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)"), "warn", "{n} failed payments in the last 7 days", "orders.html");
    add(await n("SELECT COUNT(*) FROM payments WHERE JSON_EXTRACT(gateway_response, '$.flag') IS NOT NULL AND status IN ('initiated','success')"), "bad", "{n} online payments need attention", "returns.html");
    add(await n("SELECT COUNT(*) FROM refunds WHERE status IN ('pending','failed')"), "warn", "{n} refunds not finished", "returns.html"); }
  if (ok("tailors.manage")) { add(await n("SELECT COUNT(*) FROM tailor_assignments WHERE status = 'pending_assignment'"), "warn", "{n} production tasks need a tailor", "people.html");
    add(await n("SELECT COUNT(*) FROM tailor_assignments WHERE due_on < CURDATE() AND status NOT IN ('completed','ready_for_dispatch')"), "bad", "{n} production tasks are overdue", "people.html"); }
  if (ok("merchants.manage")) add(await n("SELECT COUNT(*) FROM (SELECT (SELECT COALESCE(SUM(total_amount),0) FROM merchant_purchases WHERE merchant_id = m.id) - (SELECT COALESCE(SUM(amount),0) FROM merchant_payments WHERE merchant_id = m.id) AS owed FROM merchants m) t WHERE t.owed > 0"), "info", "{n} merchants have unpaid balances", "manage.html");
  if (ok("payroll.manage")) add(await n("SELECT COUNT(DISTINCT tailor_id) FROM tailor_payments WHERE kind = 'wage' AND status <> 'paid'"), "info", "{n} tailors have pending wages", "people.html");
    return out;
}
// Email the Super Admin a plain summary (only when there is something to say). Uses the same email switch as everything else (mock = simulated).
async function emailDigest(pool) {
  const alerts = await getAlerts(pool, () => true); if (!alerts.length) return 0;
  const [admins] = await pool.query("SELECT email FROM users WHERE super_flag = 1 AND is_active = 1"), base = String(process.env.APP_BASE_URL || "").replace(/\/$/, "");
  const text = "Needs attention:\n\n" + alerts.map(a => `- ${a.text}${base ? " (" + base + "/admin/" + a.link + ")" : ""}`).join("\n");
  const { deliver } = require("./notify"); let sent = 0;
  for (const a of admins) { try { await deliver("email", a.email, "Meher Textile Traders: daily summary", text); sent++; } catch (e) { console.error("daily summary not sent:", e.message); } }
  return sent;
}
module.exports = { getAlerts, emailDigest };
