const test = require("node:test"), assert = require("node:assert");
const S = require("../src/shopquery");

test("filters become parameters, never SQL text", () => {
  const f = S.parseShop({ q: "linen'; DROP TABLE products;--", category: "casual-shirts", min: "500", max: "2000", size: "M", color: "Blue", stock: "1", sort: "price_asc" }), w = S.buildWhere(f);
  assert.ok(!w.sql.includes("DROP")); assert.ok(!w.sql.includes("linen"));                         // the search text is only in args
  assert.ok(w.args.includes("%linen'; DROP TABLE products;--%")); assert.deepEqual(w.args.slice(-3), [2000, "M", "Blue"]);
});
test("an unknown sort falls back to newest; bad category/size are ignored", () => {
  const f = S.parseShop({ sort: "id; DROP TABLE x", category: "Bad Category!", size: "M; --" });
  assert.equal(f.sort, "newest"); assert.equal(f.category, ""); assert.equal(f.size, "");
});
test("size, colour and stock must match the same variant", () => {
  const w = S.buildWhere(S.parseShop({ size: "L", color: "Sand", stock: "1" }));
  assert.equal((w.sql.match(/EXISTS/g) || []).length, 1); assert.ok(w.sql.includes("v.size = ? AND v.color = ? AND i.quantity - i.reserved_qty > 0"));
});
test("typed % and _ are not wildcards", () => { assert.equal(S.escapeLike("50%_off"), "50\\%\\_off"); });
test("page numbers and prices are sanitised", () => {
  const f = S.parseShop({ page: "-3", min: "abc", max: "-5" }); assert.equal(f.page, 1); assert.equal(f.min, null); assert.equal(f.max, null);
});

test("brand filter is a parameter and sits before the variant filters", () => {
  const w = S.buildWhere(S.parseShop({ brand: "Meher'; DROP--", size: "M" }));
  assert.ok(w.sql.includes("p.brand = ?") && !w.sql.includes("DROP")); assert.deepEqual(w.args, ["Meher'; DROP--", "M"]);
});
