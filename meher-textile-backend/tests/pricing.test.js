const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const P = require("../src/pricing");

test("sale price maths", () => { assert.equal(P.campaignPrice(1000, 20), 800); assert.equal(P.campaignPrice(999, 10), 899.1); assert.equal(P.campaignPrice(500, 0), 500); });
test("a sale needs a name, 1-90 percent, and an end after the start", () => {
  const ok = { name: "Diwali sale", discount_percent: 20, starts_at: "2026-12-10 09:00", ends_at: "2026-12-12 23:59" };
  assert.equal(P.checkCampaign(ok).starts, "2026-12-10 09:00:00");
  assert.throws(() => P.checkCampaign({ ...ok, discount_percent: 100 }), /at most 90/); assert.throws(() => P.checkCampaign({ ...ok, discount_percent: 0 }));
  assert.throws(() => P.checkCampaign({ ...ok, ends_at: "2026-12-09 09:00" }), /end after/); assert.throws(() => P.checkCampaign({ ...ok, name: "" }));
  assert.doesNotThrow(() => P.checkCampaign({ ...ok, starts_at: "2026-12-10T09:00", ends_at: "2026-12-12T23:59" }));      // browser date-time format
});
test("the SQL uses only active campaigns inside their dates, best one wins, parent categories count", () => {
  const sql = P.effective("p.selling_price", "p.category_id");
  assert.ok(sql.includes("MAX(cp.discount_percent)") && sql.includes("cp.is_active = 1") && sql.includes("cp.starts_at <=") && sql.includes("cp.ends_at >=") && sql.includes("parent_id") && sql.includes("p.is_digital = 1"));       // vouchers are never discounted
});
test("customer-facing queries never read the raw selling price as the price", () => {                       // so the shop, product page, bag and checkout can never disagree
  const root = path.join(__dirname, ".."), files = ["src/routes/home.js", "src/routes/products.js", "src/routes/me.js", "src/routes/storefront.js", "src/shopquery.js", "src/orderflow.js"], bad = [];
  for (const f of files) { const t = fs.readFileSync(path.join(root, f), "utf8"); if (/selling_price\s+AS\s+price/i.test(t)) bad.push(f); }
  assert.deepEqual(bad, []);
  for (const f of ["src/shopquery.js", "src/orderflow.js", "src/routes/home.js"]) assert.ok(/effective\(/.test(fs.readFileSync(path.join(root, f), "utf8")), `${f} does not use effective()`);
});
