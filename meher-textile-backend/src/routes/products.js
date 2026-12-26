// products.js — public (read-only) product API. The JSON shape matches getProduct() in the frontend demo.
const express = require("express");
const { pool } = require("../db");
const { CARD_FIELDS, FROM } = require("../shopquery");
const { effective, nowLocal } = require("../pricing");
const router = express.Router();

// GET /api/products  -> list of active products with total available stock
router.get("/", async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.sku, p.name, c.name AS cat, ${effective("p.selling_price", "p.category_id")} AS price, p.mrp,
              COALESCE(SUM(i.quantity - i.reserved_qty), 0) AS stock
         FROM products p JOIN categories c ON c.id = p.category_id
         LEFT JOIN product_variants v ON v.product_id = p.id AND v.is_active = 1
         LEFT JOIN inventory i ON i.variant_id = v.id
        WHERE p.is_active = 1 GROUP BY p.id ORDER BY p.created_at DESC LIMIT 100`);
    res.json({ products: rows });
  } catch (e) { next(e); }
});

// GET /api/products/:id  -> one product with variants (stock per colour+size) and approved reviews
router.get("/:id", async (req, res, next) => {
  try {
    const key = String(req.params.id), byId = /^\d+$/.test(key);                 // the address can use the id or the readable slug
    if (!byId && !/^[a-z0-9-]{1,160}$/.test(key)) return res.status(400).json({ error: "Invalid product" });   // validate input
    const [[p]] = await pool.query(
      `SELECT p.id, p.slug, p.category_id, (p.is_digital = 1) AS digital, p.sku, p.name, c.name AS cat, p.description AS \`desc\`, ${effective("p.selling_price", "p.category_id")} AS price, p.mrp, p.is_demo
         FROM products p JOIN categories c ON c.id = p.category_id WHERE ${byId ? "p.id" : "p.slug"} = ? AND p.is_active = 1`, [key]); // "?" = safe parameter (stops SQL injection)
    if (!p) return res.status(404).json({ error: "Product not found" });
    const id = p.id;
    const [variants] = await pool.query(
      `SELECT v.id, v.sku, v.color, v.color_hex AS hex, v.size, GREATEST(i.quantity - i.reserved_qty, 0) AS stock,
              ${effective("COALESCE(v.price_override, p.selling_price)", "p.category_id")} AS price
         FROM product_variants v JOIN inventory i ON i.variant_id = v.id JOIN products p ON p.id = v.product_id WHERE v.product_id = ? AND v.is_active = 1
         ORDER BY v.color, FIELD(v.size,'S','M','L','XL','XXL')`, [id]);
    const [reviews] = await pool.query(
      `SELECT cu.name, r.rating AS stars, (r.order_item_id IS NOT NULL) AS verified, r.body AS text
         FROM product_reviews r JOIN customers cu ON cu.id = r.customer_id WHERE r.product_id = ? AND r.is_approved = 1`, [id]);
    const rating = reviews.length ? +(reviews.reduce((s, r) => s + r.stars, 0) / reviews.length).toFixed(1) : null;
    const [images] = await pool.query("SELECT color, view_type, url FROM product_images WHERE product_id = ? ORDER BY sort_order, id", [id]);
    const [[sale]] = await pool.query(`SELECT cp.name, cp.discount_percent AS percent, cp.ends_at FROM campaigns cp WHERE cp.is_active = 1 AND cp.starts_at <= ${nowLocal()} AND cp.ends_at >= ${nowLocal()}
        AND (cp.category_id IS NULL OR cp.category_id = ? OR cp.category_id = (SELECT parent_id FROM categories WHERE id = ?)) ORDER BY cp.discount_percent DESC LIMIT 1`, [p.category_id, p.category_id]);
    const [related] = await pool.query(`SELECT ${CARD_FIELDS} ${FROM} WHERE p.is_active = 1 AND c.is_active = 1 AND p.category_id = (SELECT category_id FROM products WHERE id = ?) AND p.id <> ? ORDER BY sold DESC, p.id DESC LIMIT 4`, [id, id]);
    res.json({ ...p, sale: sale || null, related: related.map(r => ({ ...r, demo: !!r.demo, color: r.color || "#C9B79C", stock: Number(r.stock) })), rating, variants, reviews, images, views: ["Front", "Back", "Side", "Fabric close-up"] });
  } catch (e) { next(e); }
});
module.exports = router;
