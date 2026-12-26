// schema.test.js — reads the SQL migrations and the program code TOGETHER and checks they agree (no database needed).
// It catches the classic mistakes: a table or column name typed wrong in a query that would only fail when that page is used.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(f, "utf8");
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (e.name === "node_modules" || e.name === "tests" ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
const splitTop = s => { const out = []; let depth = 0, cur = "", q = null; for (const ch of s) { if (q) { cur += ch; if (ch === q) q = null; continue; } if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; } if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };

// ---- build the schema (table -> set of columns) from the migrations, in order ----
const schema = new Map();
for (const f of fs.readdirSync(path.join(root, "db/migrations")).sort()) {
  const sql = read(path.join(root, "db/migrations", f)).replace(/--[^\n]*/g, "");
  for (const m of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\);/g)) {
    const cols = new Set(); for (const part of splitTop(m[2])) { const w = part.split(/\s+/)[0]; if (!/^(PRIMARY|FOREIGN|UNIQUE|INDEX|KEY|CHECK|CONSTRAINT)$/i.test(w)) cols.add(w); }
    schema.set(m[1], cols);
  }
  for (const m of sql.matchAll(/ALTER TABLE (\w+)([\s\S]*?);/g)) for (const part of splitTop(m[2])) { const c = /^ADD COLUMN (\w+)/i.exec(part); if (c) schema.get(m[1]).add(c[1]); }
}
schema.set("schema_migrations", new Set(["name", "ran_at"]));
const files = walk(root).filter(f => f.endsWith(".js") && !f.includes("/tests/"));

test("the migrations define the tables the brief asks for", () => {
  for (const t of ["users", "roles", "permissions", "managers", "customers", "customer_addresses", "customer_measurements", "categories", "products", "product_images", "product_variants", "product_reviews", "inventory", "inventory_transactions",
    "merchants", "merchant_purchases", "merchant_purchase_items", "merchant_payments", "employees", "tailors", "tailor_assignments", "production_records", "tailor_payments", "attendance", "salaries", "salary_payments",
    "orders", "order_items", "order_status_history", "carts", "cart_items", "wishlists", "coupons", "payments", "refunds", "returns", "shipments", "notifications", "expenses", "audit_logs", "settings"])
    assert.ok(schema.has(t), `missing table: ${t}`);
});
test("every table named in a query exists", () => {
  const bad = [];
  for (const f of files) for (const m of read(f).matchAll(/\b(?:FROM|JOIN|INTO|(?<!KEY )UPDATE)\s+([a-z_]+)\b/g)) if (!schema.has(m[1]) && !["dual"].includes(m[1])) bad.push(`${path.relative(root, f)}: ${m[1]}`);
  assert.deepEqual([...new Set(bad)], []);
});
test("every column in an INSERT exists in its table", () => {
  const bad = [];
  for (const f of files) for (const m of read(f).matchAll(/INSERT(?: IGNORE)? INTO (\w+) \(([^)]*)\)/g)) {
    const cols = schema.get(m[1]); if (!cols) continue;
    for (const c of m[2].split(",").map(s => s.trim()).filter(Boolean)) if (!cols.has(c)) bad.push(`${path.relative(root, f)}: ${m[1]}.${c}`);
  }
  assert.deepEqual([...new Set(bad)], []);
});
test("every column in a plain UPDATE ... SET exists in its table", () => {
  const bad = [];
  for (const f of files) for (const m of read(f).matchAll(/UPDATE (\w+)(?: (\w+))?(?: JOIN \w+ \w+ ON [^S]*?)? SET ([^"`;]*?)(?: WHERE |"|`)/g)) {
    const cols = schema.get(m[1]); if (!cols || m[3].includes("${")) continue;
    for (const part of splitTop(m[3])) { const left = part.split("=")[0].trim().replace(/^\w+\./, ""); if (/^\w+$/.test(left) && !cols.has(left)) bad.push(`${path.relative(root, f)}: ${m[1]}.${left}`); }
  }
  assert.deepEqual([...new Set(bad)], []);
});
test("queries never glue request data into SQL text", () => {
  // Look only at the SQL text itself (the first string given to .query), not at the parameter list after it.
  const bad = [];
  for (const f of files) for (const m of read(f).matchAll(/\.query\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g))
    for (const e of m[2].matchAll(/\$\{\s*([^}]*)\}/g)) if (/^(req\b|body\b|b\.|[a-z]+\.(query|body|params)\b)/.test(e[1].trim())) bad.push(`${path.relative(root, f)}: \${${e[1].trim()}}`);
  assert.deepEqual(bad, []);
});
