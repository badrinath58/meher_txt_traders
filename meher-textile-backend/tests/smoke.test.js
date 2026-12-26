// smoke.test.js — runs EVERY route handler once (with a fake database and fake request) and fails if any of them mentions a variable that does not exist
// ("x is not defined" or "x is not a function"). That kind of typo only crashes when the screen is used, and no syntax check can see it. It does not judge business results.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const root = path.join(__dirname, "..");
const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : stub()), apply: () => stub(), construct: () => stub() });
const handlers = [];                                                        // { file, method, route, fn }
let currentFile = "";
const fakeRouter = () => { const r = {}; for (const m of ["get", "post", "patch", "put", "delete"]) r[m] = (route, ...fns) => { const fn = fns[fns.length - 1]; if (typeof fn === "function") handlers.push({ file: currentFile, method: m.toUpperCase(), route, fn }); return r; }; r.use = () => r; return r; };
const fakeExpress = Object.assign(() => ({ use() {}, get() {}, post() {}, listen() {} }), { Router: fakeRouter, json: () => () => {} });
const row = new Proxy({}, { get: () => 1 });                                // a database row where every column is 1
const query = async () => [[row], []];
const fakeConn = { query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {}, end: async () => {} };
const fakeMysql = { createPool: () => ({ query, getConnection: async () => fakeConn, end: async () => {} }), createConnection: async () => fakeConn };
const realLoad = Module._load;
Module._load = function (request) {
  if (request === "express") return fakeExpress;
  if (request === "mysql2/promise") return fakeMysql;
  if (request.startsWith(".") || path.isAbsolute(request) || request.startsWith("node:") || Module.builtinModules.includes(request)) return realLoad.apply(this, arguments);
  return stub();
};
global.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), headers: { get: () => null } });
process.env.STAFF_JWT_SECRET = "s".repeat(40); process.env.CUSTOMER_JWT_SECRET = "c".repeat(40); process.env.TOTP_ENC_KEY = "ab".repeat(32);

const routeFiles = fs.readdirSync(path.join(root, "src", "routes")).filter(f => f.endsWith(".js"));
for (const f of routeFiles) { currentFile = f; require(path.join(root, "src", "routes", f)); }

const BODIES = [{}, { name: "Test Name", email: "a@b.co", phone: "9876543210", password: "Abcdefgh12", current: "Abcdefgh12", next: "Abcdefgh13", code: "123456", amount: 100, qty: 1, status: "approved", kind: "wage",
  period_month: "2026-12", paid_on: "2026-12-01", spent_on: "2026-12-01", record_date: "2026-12-01", att_date: "2026-12-01", date: "2026-12-01", completed_qty: 1, accepted_qty: 1, rejected_qty: 0, rework_qty: 0, change: 1, type: "adjustment", note: "n",
  variant_id: 1, product_id: 1, order_item_id: 1, merchant_id: 1, tailor_id: 1, employee_id: 1, order_id: 1, address_id: 1, payment_method: "cod", idempotency_key: "abcdefgh1234", sku: "SKU-1", category_id: 1, mrp: 100, selling_price: 90, price_override: 50,
  title: "T", body: "Some body text here", message: "A message long enough", line1: "1 Road", city: "City", state: "State", pincode: "560001", rating: 5, reason: "defective", description: "d", profile_name: "p", garment_type: "top", measurements: { Chest: 40 },
  discount_type: "flat", discount_value: 10, discount_percent: 10, category: "fabric", unit: "m", quantity: 1, items: [{ raw_material_id: 1, qty_received: 1, unit_price: 10, id: 1, qty_rejected: 0 }], variants: [{ color: "Red", hex: "#ff0000", size: "M", qty: 1, cost: 1 }],
  starts_at: "2026-12-01 10:00:00", ends_at: "2026-12-02 10:00:00", expires_at: "2026-12-02 10:00:00", payment_type: "monthly", monthly_salary: 100, job_role: "r", amounts: [500], outcome: "success", challenge: "x", endpoint: "https://x.example/p", keys: { p256dh: "a", auth: "b" },
  marketing: true, priceAlerts: true, channels: { email: true, sms: true, whatsapp: false, push: false }, active: true, approved: true, is_active: true, value: 500, contentType: "image/png", size: 100, view_type: "front", url: "https://x.example/i.png", tags: ["new"], key: "shipping_provider" }];
const fakeRes = () => { const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json() { return this; }, send() { return this; }, type() { return this; }, set() { return this; }, cookie() { return this; }, clearCookie() { return this; }, redirect() { return this; } }; return res; };
const fakeReq = body => ({ params: new Proxy({}, { get: (t, k) => (k === "slug" ? "x" : k === "kind" ? "staff" : "1") }), query: { q: "a", from: "2026-12-01", to: "2026-12-31", month: "2026-12", code: "ABC", ids: "1,2", status: "pending", period: "monthly", date: "2026-12-01", group: "day" }, body,
  staff: { id: 1, name: "S", email: "s@x.co", role: "super_admin", granted: new Set(), totp_enabled: 0 }, customer: { id: 1, email: "c@x.co", phone: "9876543210", email_verified: 1, phone_verified: 1 }, cookies: {}, ip: "127.0.0.1", path: "/", get: () => "" });

test("the smoke test found the route handlers", () => assert.ok(handlers.length > 150, `only ${handlers.length} handlers found`));
test("no route handler mentions a variable or function that does not exist", async () => {
  const bad = [];
  for (const h of handlers) for (const body of BODIES) {
    try { await Promise.race([h.fn(fakeReq(body), fakeRes(), () => {}), new Promise(r => setTimeout(r, 1500))]); }
    catch (e) { if (e instanceof ReferenceError || (e instanceof TypeError && /is not a function/.test(e.message))) bad.push(`${h.file} ${h.method} ${h.route}: ${e.message}`); }
  }
  assert.deepEqual([...new Set(bad)], []);
});
