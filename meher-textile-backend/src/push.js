// push.js — browser (web push) notifications, using the free open-source `web-push` library and your own VAPID keys.
// Generate keys once:  npx web-push generate-vapid-keys   then set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (a mailto: address) and PUSH_MODE=webpush.
// NOT yet tested in a real browser. A browser the customer removed (HTTP 404/410) is deleted from our list automatically.
const { pool } = require("./db");
const configured = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
async function sendToCustomer(customerId, payload) {
  if (!configured()) throw new Error("Push is not configured (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT)");
  const webpush = require("web-push");                                              // loaded only when used
  webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const [subs] = await pool.query("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE customer_id = ?", [customerId]);
  if (!subs.length) throw new Error("No browser is subscribed");
  let ok = 0;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: payload.title, body: payload.body, url: "/me.html#notifications" })); ok++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await pool.query("DELETE FROM push_subscriptions WHERE id = ?", [s.id]); }
  }
  if (!ok) throw new Error("No browser accepted the notification");
}
module.exports = { configured, sendToCustomer };
