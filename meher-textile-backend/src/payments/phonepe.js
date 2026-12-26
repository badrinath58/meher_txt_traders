// payments/phonepe.js — PhonePe Standard Checkout (API v2), written from PhonePe's developer documentation.
// Flow: get OAuth token -> create payment (get a redirect URL) -> customer pays on PhonePe -> WE ask PhonePe for the order status.
// We never trust the browser return URL: money is confirmed only by the Order Status API (and the verified webhook triggers that same check).
// NOT yet tested against a live merchant account: run it in the PhonePe SANDBOX first (PHONEPE_ENV=sandbox).
const crypto = require("crypto");
const { http } = require("../stockmath");

const BASES = {
  sandbox: { auth: "https://api-preprod.phonepe.com/apis/pg-sandbox", pg: "https://api-preprod.phonepe.com/apis/pg-sandbox" },
  production: { auth: "https://api.phonepe.com/apis/identity-manager", pg: "https://api.phonepe.com/apis/pg" }
};
const REQUIRED = ["PHONEPE_CLIENT_ID", "PHONEPE_CLIENT_SECRET", "PHONEPE_CLIENT_VERSION", "PHONEPE_WEBHOOK_USER", "PHONEPE_WEBHOOK_PASS", "APP_BASE_URL"];
const env = () => process.env.PHONEPE_ENV === "production" ? "production" : "sandbox";
const configured = () => REQUIRED.every(k => process.env[k]);

// ---- pure helpers (unit-tested, no network) ----
const toPaise = rupees => Math.round(Number(rupees) * 100);                  // PhonePe wants paise: Rs 10 = 1000
const mapState = s => s === "COMPLETED" ? "success" : s === "FAILED" ? "failed" : "pending";
const amountMatches = (remote, rupees) => Number(remote && remote.amount) === toPaise(rupees);   // never confirm if the amount differs
// The Authorization header PhonePe sends with a webhook is SHA256("username:password"). Compare in constant time.
function webhookAuthOk(header, user, pass) {
  if (!header || !user || !pass) return false;
  const expected = crypto.createHash("sha256").update(`${user}:${pass}`).digest("hex"), got = String(header).trim().toLowerCase();
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}
function buildPayBody({ merchantOrderId, amountPaise, redirectUrl, expireAfter = 900, message = "Meher Textile Traders order" }) {
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(merchantOrderId)) throw http(500, "Bad merchant order id");   // PhonePe: max 63 chars, only _ and -
  if (!(amountPaise >= 100)) throw http(400, "Amount is below the minimum of Rs 1");
  return { merchantOrderId, amount: amountPaise, expireAfter: Math.min(Math.max(expireAfter, 300), 3600),  // PhonePe allows 300-3600 seconds
    paymentFlow: { type: "PG_CHECKOUT", message, merchantUrls: { redirectUrl } } };
}

// ---- network calls ----
let tokenCache = null;
async function getToken() {
  if (tokenCache && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;      // reuse until a minute before it expires
  const res = await fetch(BASES[env()].auth + "/v1/oauth/token", { method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.PHONEPE_CLIENT_ID, client_version: process.env.PHONEPE_CLIENT_VERSION, client_secret: process.env.PHONEPE_CLIENT_SECRET, grant_type: "client_credentials" }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw http(502, "Payment provider sign-in failed");
  tokenCache = { token: j.access_token, exp: Number(j.expires_at || 0) * 1000 };          // expires_at is in seconds
  return tokenCache.token;
}
async function pg(method, path, body) {
  const res = await fetch(BASES[env()].pg + path, { method, signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", Authorization: `O-Bearer ${await getToken()}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
async function createPayment(args) {
  const { status, json } = await pg("POST", "/checkout/v2/pay", buildPayBody(args));
  if (status >= 400 || !json.redirectUrl) throw http(502, "Could not start the payment. Please try again.");
  return { providerOrderId: json.orderId, redirectUrl: json.redirectUrl, expireAt: json.expireAt };   // redirectUrl must be used exactly as given
}
async function getOrderStatus(merchantOrderId) {
  const { status, json } = await pg("GET", `/checkout/v2/order/${encodeURIComponent(merchantOrderId)}/status?details=false&errorContext=true`);
  if (json.code === "INVALID_MERCHANT_ORDER_ID" || status === 404) return { state: "UNKNOWN" };
  if (status >= 400) throw http(502, "Could not check the payment status");
  return json;
}
// ---- refunds (POST /payments/v2/refund, status: GET /payments/v2/refund/{id}/status) ----
const mapRefundState = s => s === "COMPLETED" ? "processed" : s === "FAILED" ? "failed" : "pending";
const refundIdFor = paymentId => `RF${paymentId}-${Date.now()}`.slice(0, 63);          // our unique id; max 63 characters
async function createRefund({ merchantRefundId, originalMerchantOrderId, amountPaise }) {
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(merchantRefundId)) throw http(500, "Bad refund id");
  const { status, json } = await pg("POST", "/payments/v2/refund", { merchantRefundId, originalMerchantOrderId, amount: amountPaise });
  if (status >= 500) throw http(502, "Refund service unavailable");                      // unknown outcome: caller keeps the refund PENDING and checks later
  if (status >= 400) return { ok: false, state: "FAILED", errorCode: json.code || json.errorCode || "REFUND_REJECTED" };   // PhonePe refused it (e.g. amount too high)
  return { ok: true, state: json.state || "PENDING", providerRefundId: json.refundId };
}
async function getRefundStatus(merchantRefundId) {
  const { status, json } = await pg("GET", `/payments/v2/refund/${encodeURIComponent(merchantRefundId)}/status`);
  if (status >= 400) throw http(502, "Could not check the refund status");
  return json;
}
module.exports = { mapRefundState, refundIdFor, createRefund, getRefundStatus, configured, env, toPaise, mapState, amountMatches, webhookAuthOk, buildPayBody, createPayment, getOrderStatus };
