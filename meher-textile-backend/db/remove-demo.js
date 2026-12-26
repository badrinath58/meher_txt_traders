// remove-demo.js — run ONCE before going live: removes the demo products (is_demo = 1) and the demo customer.
// A demo product that already appears in a real order or a merchant purchase is hidden instead of deleted, so history stays correct.
// Best practice: go live on a FRESH database (run migrations, skip the demo seed). Use this only if you already seeded demo data.
const { pool, withTransaction } = require("../src/db");
const BY_VARIANT = ["cart_items", "inventory_reservations", "inventory_transactions", "inventory"];     // fixed list, never user input
(async () => {
  const [demo] = await pool.query("SELECT id FROM products WHERE is_demo = 1");
  let removed = 0, hidden = 0;
  for (const p of demo) await withTransaction(async conn => {
    const [vs] = await conn.query("SELECT id FROM product_variants WHERE product_id = ?", [p.id]), ids = vs.map(v => v.id);
    const [[used]] = ids.length ? await conn.query("SELECT (SELECT COUNT(*) FROM order_items WHERE variant_id IN (?)) + (SELECT COUNT(*) FROM merchant_purchase_items WHERE variant_id IN (?)) AS n", [ids, ids]) : [[{ n: 0 }]];
    if (used.n > 0) { await conn.query("UPDATE products SET is_active = 0 WHERE id = ?", [p.id]); hidden++; return; }
    for (const t of BY_VARIANT) if (ids.length) await conn.query(`DELETE FROM ${t} WHERE variant_id IN (?)`, [ids]);
    await conn.query("DELETE FROM wishlists WHERE product_id = ?", [p.id]); await conn.query("DELETE FROM product_reviews WHERE product_id = ?", [p.id]);
    await conn.query("DELETE FROM products WHERE id = ?", [p.id]);                                    // variants, images and tags go with it
    removed++;
  });
  const [c] = await pool.query("DELETE FROM customers WHERE email = 'demo@example.com' AND NOT EXISTS (SELECT 1 FROM orders WHERE customer_id = customers.id)");
  console.log(`Demo products removed: ${removed}, hidden (used in real records): ${hidden}, demo customer removed: ${c.affectedRows}`);
  await pool.end();
})().catch(e => { console.error("Failed:", e.message); process.exit(1); });
