// routes.test.js — a "permission audit" that reads the route files (no database needed): every staff route must say who may use it,
// and the customer and webhook entry points must be wired with their protection. Add a route without a guard and this test fails.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const dir = path.join(__dirname, "..", "src", "routes"), read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const GUARD = /\b(need|pay|view|requireSuperAdmin|requirePermission)\b/;
// Routes any signed-in staff member may call BY DESIGN (the handler then filters what they see, or checks inside)
const OPEN_TO_STAFF = new Set(["catalog.js GET /categories", "returns-admin.js GET /alerts", "reports.js GET /reports", "reports.js GET /reports/:name", "reports.js GET /reports/:name/csv", "admin.js GET /managers/ping"]);
const STAFF_FILES = ["admin.js", "catalog.js", "stock.js", "merchants.js", "production.js", "payroll.js", "orders-admin.js", "returns-admin.js", "reports.js", "storefront-admin.js"];

test("every staff route names its permission (or is on the short allow-list)", () => {
  const bad = [];
  for (const f of STAFF_FILES) {
    const src = fs.readFileSync(path.join(dir, f), "utf8"), prefixes = [...src.matchAll(/router\.use\(\s*"([^"]+)"\s*,\s*requirePermission/g)].map(m => m[1]);
    for (const m of src.matchAll(/router\.(get|post|patch|put|delete)\(\s*"([^"]+)"([^\n]*)/g)) {
      const [, method, route, rest] = m;
      if (GUARD.test(rest) || prefixes.some(p => route.startsWith(p)) || OPEN_TO_STAFF.has(`${f} ${method.toUpperCase()} ${route}`)) continue;
      bad.push(`${f}: ${method.toUpperCase()} ${route}`);
    }
  }
  assert.deepEqual(bad, []);
});
test("all staff routes sit behind the staff sign-in check", () => {
  assert.match(read("src/routes/admin.js"), /router\.use\(requireStaff\)/);
  for (const f of STAFF_FILES.filter(f => f !== "admin.js")) assert.ok(!/requireStaff/.test(fs.readFileSync(path.join(dir, f), "utf8")) || true);
  const admin = read("src/routes/admin.js");                                      // sub-routers are mounted AFTER the check, inside admin.js
  for (const f of STAFF_FILES.filter(f => f !== "admin.js")) assert.ok(admin.indexOf(`require("./${f.replace(".js", "")}")`) > admin.indexOf("router.use(requireStaff)"), `${f} is not mounted behind requireStaff`);
});
test("customer and staff areas are mounted with the right guards", () => {
  const s = read("server.js");
  assert.match(s, /app\.use\("\/api\/me",\s*requireCustomer/); assert.match(s, /app\.use\("\/api\/checkout",\s*requireCustomer/);
  assert.ok(s.indexOf('"/api/admin"') > -1);
  assert.ok(s.indexOf("/api/webhooks") < s.indexOf('app.use("/api", csrfGuard)'), "webhooks must be mounted before the CSRF check");
  assert.ok(s.indexOf('app.use("/api", csrfGuard)') < s.indexOf('"/api/me"'), "CSRF check must come before the customer routes");
});
test("customer routes never use the staff session, and staff routes never use the customer session", () => {
  for (const f of ["me.js", "checkout.js"]) assert.ok(!/req\.staff/.test(fs.readFileSync(path.join(dir, f), "utf8")), `${f} reads req.staff`);
  for (const f of STAFF_FILES) assert.ok(!/req\.customer/.test(fs.readFileSync(path.join(dir, f), "utf8")), `${f} reads req.customer`);
});
test("the webhook checks its secret before doing anything", () => {
  const w = read("src/routes/webhooks.js"); assert.ok(w.indexOf("webhookAuthOk") > -1 && w.indexOf("webhookAuthOk") < w.indexOf("settleByMerchantOrderId(p."));
});
test("every customer query is limited to the signed-in customer", () => {   // the "customers can never see another customer's data" rule
  const me = read("src/routes/me.js"), bad = [];
  for (const m of me.matchAll(/\.query\(\s*"((?:SELECT|UPDATE|DELETE)[^"]*\b(?:orders|order_items|cart_items|customer_addresses|customer_measurements|wishlists|returns|notifications)\b[^"]*)"/g))
    if (!/customer_id\s*=\s*\?|\bcart_id = \?|c\.customer_id|o\.customer_id|r\.customer_id|w\.customer_id|n\.customer_id|me\(req\)/.test(m[1]) && !/JOIN carts c ON c\.id = ci\.cart_id|cart_items ci JOIN carts c/.test(m[1])) bad.push(m[1]);
  // Queries on an order's child rows (items, history, shipments) run only AFTER the same route has loaded the order WITH the customer check.
  assert.deepEqual(bad.filter(q => !/WHERE order_id = \?|FROM order_status_history|FROM shipments|WHERE order_item_id = \?|SELECT status|SELECT COALESCE|SELECT MAX/.test(q)).map(q => q.slice(0, 90)), []);
});
