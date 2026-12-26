// flow.test.js — END-TO-END tests of the money and stock rules, run against a REAL (throwaway) MySQL database through the real API.
// Not run by default. To run:  create an empty database whose name ends in _test, set TEST_DB_HOST, TEST_DB_USER, TEST_DB_PASSWORD, TEST_DB_NAME
// (and TEST_DB_SSL=true if your provider needs it), then:  npm run test:integration
// SAFETY: it DROPS every table in that database first, so it refuses to run unless the name ends in _test.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const T = process.env;
const enabled = !!(T.TEST_DB_HOST && T.TEST_DB_NAME && /_test$/.test(T.TEST_DB_NAME));
const it = (name, fn) => test(name, { skip: enabled ? false : "set TEST_DB_HOST/USER/PASSWORD/NAME (name must end in _test) to run" }, fn);
let server, base, pool, S = {}, counter = 0;

// A tiny browser: keeps cookies between calls, sends the CSRF header like the real website does.
class Client {
  constructor() { this.cookies = {}; }
  async call(method, p, body) {
    const res = await fetch(base + p, { method, headers: { "Content-Type": "application/json", "X-MT-CSRF": "1", Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) { const pair = c.split(";")[0], i = pair.indexOf("="); this.cookies[pair.slice(0, i)] = pair.slice(i + 1); }
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
}
async function customer(verified = true) {
  const bcrypt = require("bcryptjs"), n = ++counter, email = `shopper${n}@test.local`;
  const [r] = await pool.query("INSERT INTO customers (name, email, phone, password_hash, email_verified, phone_verified) VALUES (?,?,?,?,?,?)", [`Shopper ${n}`, email, `9${String(100000000 + n)}`, bcrypt.hashSync("CustomerPass123", 4), verified ? 1 : 0, verified ? 1 : 0]);
  const [a] = await pool.query("INSERT INTO customer_addresses (customer_id, label, line1, city, state, pincode, is_default) VALUES (?, 'Home', '1 Test Road', 'Bengaluru', 'Karnataka', '560001', 1)", [r.insertId]);
  const c = new Client(); c.id = r.insertId; c.addressId = a.insertId;
  assert.equal((await c.call("POST", "/api/auth/customer/login", { email, password: "CustomerPass123" })).status, 200);
  return c;
}
const setStock = n => pool.query("UPDATE inventory SET quantity = ?, reserved_qty = 0 WHERE variant_id = ?", [n, S.variantId]);
const stock = async () => (await pool.query("SELECT quantity, reserved_qty FROM inventory WHERE variant_id = ?", [S.variantId]))[0][0];
const addToBag = c => c.call("POST", "/api/me/cart", { variant_id: S.variantId, qty: 1 });
const place = (c, method = "cod", key = crypto.randomUUID()) => c.call("POST", "/api/checkout/place", { address_id: c.addressId, payment_method: method, idempotency_key: key });
const orderRow = async id => (await pool.query("SELECT status, payment_status, total FROM orders WHERE id = ?", [id]))[0][0];

if (enabled) {
  test.before(async () => {
    Object.assign(process.env, { DB_HOST: T.TEST_DB_HOST, DB_PORT: T.TEST_DB_PORT || "3306", DB_USER: T.TEST_DB_USER, DB_PASSWORD: T.TEST_DB_PASSWORD, DB_NAME: T.TEST_DB_NAME, DB_SSL: T.TEST_DB_SSL || "false",
      STAFF_JWT_SECRET: "s".repeat(40), CUSTOMER_JWT_SECRET: "c".repeat(40), PAYMENTS_MODE: "mock", NOTIFY_MODE: "mock", SHIPPING_MODE: "mock", NODE_ENV: "test" });
    const mysql = require("mysql2/promise");
    const conn = await mysql.createConnection({ host: T.TEST_DB_HOST, port: Number(T.TEST_DB_PORT || 3306), user: T.TEST_DB_USER, password: T.TEST_DB_PASSWORD, database: T.TEST_DB_NAME, ssl: T.TEST_DB_SSL === "true" ? { rejectUnauthorized: true } : undefined, multipleStatements: true });
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");                                            // start from an empty database
    for (const row of (await conn.query("SHOW TABLES"))[0]) await conn.query(`DROP TABLE IF EXISTS \`${Object.values(row)[0]}\``);
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of fs.readdirSync(dir).sort()) await conn.query(fs.readFileSync(path.join(dir, f), "utf8"));
    await conn.end();
    ({ pool } = require("../../src/db")); server = require("../../server").listen(0); base = `http://127.0.0.1:${server.address().port}`;
    const bcrypt = require("bcryptjs");
    S.adminEmail = "owner@test.local"; S.adminPass = "OwnerPassword123";
    const [[role]] = await pool.query("SELECT id FROM roles WHERE name = 'super_admin'");
    await pool.query("INSERT INTO users (role_id, name, email, password_hash, super_flag) VALUES (?, 'Owner', ?, ?, 1)", [role.id, S.adminEmail, bcrypt.hashSync(S.adminPass, 4)]);
    await pool.query("UPDATE settings SET setting_value = '1' WHERE setting_key = 'cod_enabled'");
    const [cat] = await pool.query("INSERT INTO categories (name, slug) VALUES ('Shirts', 'shirts')");
    const [prod] = await pool.query("INSERT INTO products (category_id, sku, slug, name, mrp, selling_price, gst_rate) VALUES (?, 'T-SHIRT-1', 't-shirt-1', 'Test Shirt', 600, 500, 5)", [cat.insertId]);
    const [v] = await pool.query("INSERT INTO product_variants (product_id, sku, color, color_hex, size) VALUES (?, 'T-SHIRT-1-BL-M', 'Blue', '#0000ff', 'M')", [prod.insertId]);
    await pool.query("INSERT INTO inventory (variant_id, quantity, cost_price) VALUES (?, 5, 300)", [v.insertId]);
    S.variantId = v.insertId;
  });
  test.after(async () => { if (server) server.close(); if (pool) await pool.end(); });
}

it("stock: two shoppers cannot both buy the last item", async () => {
  await setStock(1); const a = await customer(), b = await customer();
  assert.equal((await addToBag(a)).status, 201); assert.equal((await addToBag(b)).status, 201);
  const [ra, rb] = await Promise.all([place(a), place(b)]);                                     // at the same moment
  assert.deepEqual([ra.status, rb.status].sort(), [201, 409]);
  const s = await stock(); assert.equal(s.quantity, 0); assert.equal(s.reserved_qty, 0);        // never negative, nothing left reserved
});
it("checkout: pressing 'Place order' twice creates ONE order", async () => {
  await setStock(5); const c = await customer(), key = crypto.randomUUID(); await addToBag(c);
  const r1 = await place(c, "cod", key), r2 = await place(c, "cod", key);
  assert.equal(r1.status, 201); assert.equal(r2.status, 200); assert.equal(r1.body.order_id, r2.body.order_id);
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM orders WHERE customer_id = ?", [c.id]))[0][0].n, 1); assert.equal((await stock()).quantity, 4);
});
it("checkout: an unverified customer cannot order", async () => {
  await setStock(5); const c = await customer(false); await addToBag(c); assert.equal((await place(c)).status, 403);
});
it("stock: cancelling an unpaid order puts the item back", async () => {
  await setStock(3); const c = await customer(); await addToBag(c); const r = await place(c); assert.equal((await stock()).quantity, 2);
  assert.equal((await c.call("POST", `/api/me/orders/${r.body.order_id}/cancel`)).status, 200); assert.equal((await stock()).quantity, 3);
});
it("payment: a simulated online payment confirms the order exactly once", async () => {
  await setStock(3); const c = await customer(); await addToBag(c); const r = await place(c, "online"); assert.equal(r.body.next, "pay");
  assert.deepEqual(await stock(), { quantity: 3, reserved_qty: 1 });                              // reserved, not yet sold
  assert.equal((await c.call("POST", `/api/checkout/pay-mock/${r.body.order_id}`, { outcome: "success" })).status, 200);
  assert.equal((await c.call("POST", `/api/checkout/pay-mock/${r.body.order_id}`, { outcome: "success" })).status, 409);   // second try refused
  assert.equal((await orderRow(r.body.order_id)).payment_status, "paid"); assert.deepEqual(await stock(), { quantity: 2, reserved_qty: 0 });
});
it("payment: a wrong amount never confirms an order, and a correct one counts only once", async () => {
  const phonepe = require("../../src/payments/phonepe"), settle = require("../../src/payments/settle"), original = phonepe.getOrderStatus;
  await setStock(3); const c = await customer(); await addToBag(c); const r = await place(c, "online"), order = await orderRow(r.body.order_id), mid = `MT${r.body.order_id}-TEST`;
  await pool.query("INSERT INTO payments (order_id, gateway, merchant_txn_id, idempotency_key, amount, status) VALUES (?, 'phonepe', ?, ?, ?, 'initiated')", [r.body.order_id, mid, mid, order.total]);
  try {
    phonepe.getOrderStatus = async () => ({ state: "COMPLETED", amount: 100 });                    // PhonePe "says" Rs 1 was paid
    assert.equal(await settle.settleByMerchantOrderId(mid), "review"); assert.equal((await orderRow(r.body.order_id)).payment_status, "pending");
    phonepe.getOrderStatus = async () => ({ state: "COMPLETED", amount: phonepe.toPaise(order.total), paymentDetails: [{ transactionId: "TXN1" }] });
    assert.equal(await settle.settleByMerchantOrderId(mid), "success"); assert.equal(await settle.settleByMerchantOrderId(mid), "success");   // called twice (browser + webhook)
    assert.equal((await orderRow(r.body.order_id)).payment_status, "paid"); assert.deepEqual(await stock(), { quantity: 2, reserved_qty: 0 });   // stock deducted ONCE
  } finally { phonepe.getOrderStatus = original; }
});
it("refunds: a payment can never be refunded for more than was paid", async () => {
  const { withTransaction } = require("../../src/db"), refunds = require("../../src/refunds");
  await setStock(3); const c = await customer(); await addToBag(c); const r = await place(c, "online");
  await c.call("POST", `/api/checkout/pay-mock/${r.body.order_id}`, { outcome: "success" });
  const [[pay]] = await pool.query("SELECT id, amount FROM payments WHERE order_id = ?", [r.body.order_id]), half = Number(pay.amount) / 2;
  await withTransaction(conn => refunds.planRefund(conn, { paymentId: pay.id, amount: half, reason: "test" }));
  await assert.rejects(withTransaction(conn => refunds.planRefund(conn, { paymentId: pay.id, amount: Number(pay.amount), reason: "test" })), /left to refund/);
});
it("privacy: a customer cannot see or cancel another customer's order", async () => {
  await setStock(5); const a = await customer(), b = await customer(); await addToBag(a); const r = await place(a);
  assert.equal((await a.call("GET", `/api/me/orders/${r.body.order_id}`)).status, 200);
  for (const [m, p] of [["GET", `/api/me/orders/${r.body.order_id}`], ["POST", `/api/me/orders/${r.body.order_id}/cancel`], ["GET", `/api/me/orders/${r.body.order_id}/invoice`]]) assert.equal((await b.call(m, p)).status, 404);
});
it("permissions: staff areas reject strangers; managers cannot use Super Admin tools; deactivation is instant", async () => {
  assert.equal((await new Client().call("GET", "/api/admin/dashboard")).status, 401);                // not signed in
  assert.equal((await (await customer()).call("GET", "/api/admin/dashboard")).status, 401);          // a customer session is a different system
  const admin = new Client(); assert.equal((await admin.call("POST", "/api/auth/staff/login", { email: S.adminEmail, password: S.adminPass })).status, 200);
  const made = await admin.call("POST", "/api/admin/managers", { name: "Manager One", email: "manager1@test.local", password: "ManagerPassword123" }); assert.equal(made.status, 201);
  const mgr = new Client(); assert.equal((await mgr.call("POST", "/api/auth/staff/login", { email: "manager1@test.local", password: "ManagerPassword123" })).status, 200);
  assert.equal((await mgr.call("GET", "/api/admin/dashboard")).status, 200);
  for (const [m, p] of [["GET", "/api/admin/managers"], ["GET", "/api/admin/finance/summary"], ["GET", "/api/admin/reports/finance"], ["GET", "/api/admin/reports/audit"], ["GET", "/api/admin/integrations"], ["GET", "/api/admin/settings"]]) assert.equal((await mgr.call(m, p)).status, 403, `${m} ${p}`);
  assert.equal((await admin.call("PATCH", `/api/admin/managers/${made.body.id}/active`, { active: false })).status, 200);
  assert.equal((await mgr.call("GET", "/api/admin/dashboard")).status, 401);                          // access revoked immediately
  const [[sa]] = await pool.query("SELECT id FROM users WHERE super_flag = 1");
  assert.equal((await admin.call("PATCH", `/api/admin/managers/${sa.id}/active`, { active: false })).status, 403);   // nobody can switch off the Super Admin
});

it("gift vouchers: bought online only, never with a coupon, code issued once, order complete at once", async () => {
  await pool.query("UPDATE settings SET setting_value = '1' WHERE setting_key = 'gift_vouchers_enabled'");
  const admin = new Client(); assert.equal((await admin.call("POST", "/api/auth/staff/login", { email: S.adminEmail, password: S.adminPass })).status, 200);
  assert.equal((await admin.call("POST", "/api/admin/gift-voucher-product", { amounts: [500] })).status, 201);
  const [[v]] = await pool.query("SELECT id FROM product_variants WHERE sku = 'GIFT-VOUCHER-VOUCHER-Rs500'"), c = await customer();
  assert.equal((await c.call("POST", "/api/me/cart", { variant_id: v.id, qty: 1 })).status, 201);
  assert.equal((await c.call("POST", "/api/checkout/place", { address_id: c.addressId, payment_method: "cod", idempotency_key: crypto.randomUUID() })).status, 400);                         // paid online only
  assert.equal((await c.call("POST", "/api/checkout/place", { address_id: c.addressId, payment_method: "online", coupon_code: "ANYCODE", idempotency_key: crypto.randomUUID() })).status, 400);   // no coupon on a voucher
  const r = await place(c, "online"); assert.equal(r.status, 201);
  assert.equal((await orderRow(r.body.order_id)).total, 500);                                                                                                                              // no delivery charge
  assert.equal((await c.call("POST", `/api/checkout/pay-mock/${r.body.order_id}`, { outcome: "success" })).status, 200);
  assert.equal((await orderRow(r.body.order_id)).status, "delivered");                                                                                                                    // nothing to ship
  const [vs] = await pool.query("SELECT balance, kind FROM coupons WHERE kind = 'voucher' AND discount_value = 500 ORDER BY id DESC LIMIT 1"); assert.equal(Number(vs[0].balance), 500);
  assert.equal((await c.call("POST", `/api/me/returns`, { order_item_id: (await pool.query("SELECT id FROM order_items WHERE order_id = ?", [r.body.order_id]))[0][0].id, kind: "refund", reason: "changed_mind", qty: 1 })).status, 409);   // vouchers cannot be returned
});
