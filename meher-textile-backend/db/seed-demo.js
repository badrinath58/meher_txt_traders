// seed-demo.js — DEMO data only (products marked is_demo=1). Never run on a live shop with real data.
// Delete later with: DELETE FROM products WHERE is_demo = 1 (after removing related rows).
const { pool } = require("../src/db");
const bcrypt = require("bcryptjs");
const CATS = ["Casual Shirts","Formal Shirts","T-Shirts","Polo T-Shirts","Jeans","Trousers","Ethnic Wear","Traditional Wear","Jackets","Hoodies","Shorts","Other Men's Fashion"];
const PRODUCTS = [ // [sku, name, category, price, mrp, base stock] — same demo items as the website
  ["DEMO-CS-001","Linen Casual Shirt","Casual Shirts",1299,1799,14],["DEMO-FS-002","Oxford Formal Shirt","Formal Shirts",1499,1999,3],
  ["DEMO-TS-003","Heavy Cotton Tee","T-Shirts",699,899,30],["DEMO-PL-004","Pique Polo","Polo T-Shirts",999,1399,9],
  ["DEMO-JN-005","Straight Fit Jeans","Jeans",1899,2499,0],["DEMO-TR-006","Pleated Trousers","Trousers",1699,2199,12],
  ["DEMO-ET-007","Cotton Kurta Set","Ethnic Wear",2299,2999,7],["DEMO-JK-008","Waxed Field Jacket","Jackets",3499,4499,5]];
const TAGS = {"DEMO-CS-001":["new","trend"],"DEMO-FS-002":["best"],"DEMO-TS-003":["best","offer"],"DEMO-PL-004":["trend","new"],"DEMO-JN-005":["best"],"DEMO-TR-006":["offer","new"],"DEMO-ET-007":["trend"],"DEMO-JK-008":["new","offer"]}; // homepage sections
const COLORS = [["Sand","#C9B79C"],["Charcoal","#4A4744"],["Olive","#7A7A5A"]], SIZES = ["S","M","L","XL"];
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

(async () => {
  for (const [i, c] of CATS.entries()) await pool.query("INSERT IGNORE INTO categories (name, slug, sort_order) VALUES (?,?,?)", [c, slug(c), i]);
  for (const [sku, name, cat, price, mrp, base] of PRODUCTS) {
    const [[c]] = await pool.query("SELECT id FROM categories WHERE name = ?", [cat]);
    const [r] = await pool.query(
      "INSERT IGNORE INTO products (category_id, sku, slug, name, description, mrp, selling_price, is_demo) VALUES (?,?,?,?,?,?,?,1)",
      [c.id, sku, slug(name), name, "Demo description. Real text is written in the admin panel.", mrp, price]);
    if (!r.insertId) continue; // product already seeded
    for (const t of TAGS[sku] || []) await pool.query("INSERT IGNORE INTO product_tags (product_id, tag) VALUES (?,?)", [r.insertId, t]);
    for (const [ci, [color, hex]] of COLORS.entries()) for (const [si, size] of SIZES.entries()) {
      const qty = base === 0 ? 0 : Math.max(0, (base + ci * 2 - si * 4) % 12); // same demo stock formula as the website
      const [v] = await pool.query("INSERT INTO product_variants (product_id, sku, color, color_hex, size) VALUES (?,?,?,?,?)",
        [r.insertId, `${sku}-${color.slice(0,2).toUpperCase()}-${size}`, color, hex, size]);
      await pool.query("INSERT INTO inventory (variant_id, quantity, location) VALUES (?,?,?)", [v.insertId, qty, "Demo shelf"]);
      if (qty) await pool.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, note) VALUES (?,'adjustment',?,'Demo seed')", [v.insertId, qty]);
    }
  }
  // One demo customer so demo reviews can exist (password is public here: demo only).
  await pool.query("INSERT IGNORE INTO customers (name, email, password_hash) VALUES ('Demo Customer','demo@example.com',?)", [bcrypt.hashSync("DemoPass123!", 10)]);
  console.log("Demo data ready."); await pool.end();
})().catch(e => { console.error("Seed failed:", e.message); process.exit(1); });
