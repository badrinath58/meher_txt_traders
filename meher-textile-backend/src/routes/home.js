// routes/home.js — PUBLIC homepage data. Everything here is controlled from the admin panel (tags, banners, categories).
const express = require("express");
const { pool } = require("../db");
const { wrap } = require("../auth");
const { CARD_FIELDS, FROM } = require("../shopquery");
const { effective, nowLocal } = require("../pricing");
const router = express.Router();
router.get("/", wrap(async (req, res) => {
  // Only banners that are active and inside their schedule window
  const [banners] = await pool.query(
    `SELECT id, title, subtitle, image_url, link_url FROM banners WHERE is_active = 1 AND (starts_at IS NULL OR starts_at <= ${nowLocal()}) AND (ends_at IS NULL OR ends_at >= ${nowLocal()}) ORDER BY sort_order, id DESC LIMIT 5`);
  const [rows] = await pool.query(
    `SELECT p.id, p.slug, p.name, c.name AS cat, ${effective("p.selling_price", "p.category_id")} AS price, p.mrp, (p.is_demo = 1) AS demo, t.tag,
            (SELECT color_hex FROM product_variants WHERE product_id = p.id AND is_active = 1 ORDER BY id LIMIT 1) AS color,
            (SELECT url FROM product_images WHERE product_id = p.id ORDER BY (view_type = 'front') DESC, sort_order, id LIMIT 1) AS image,
            (SELECT COALESCE(SUM(i.quantity - i.reserved_qty), 0) FROM product_variants v JOIN inventory i ON i.variant_id = v.id WHERE v.product_id = p.id AND v.is_active = 1) AS stock
       FROM product_tags t JOIN products p ON p.id = t.product_id JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1 ORDER BY p.id DESC`);
  const sections = { new: [], offer: [], trend: [], best: [], featured: [] };
  rows.forEach(r => { if (sections[r.tag].length < 8) sections[r.tag].push({ ...r, demo: !!r.demo, color: r.color || "#C9B79C", tag: undefined }); });
  const [categories] = await pool.query("SELECT id, name, slug FROM categories WHERE is_active = 1 ORDER BY sort_order, name");
  const [arrivals] = await pool.query(`SELECT ${CARD_FIELDS} ${FROM} WHERE p.is_active = 1 AND c.is_active = 1 ORDER BY p.id DESC LIMIT 8`);
  const [reviews] = await pool.query(`SELECT r.rating, r.body, p.name AS product, p.slug, SUBSTRING_INDEX(cu.name, ' ', 1) AS who FROM product_reviews r JOIN products p ON p.id = r.product_id
      JOIN customers cu ON cu.id = r.customer_id WHERE r.is_approved = 1 AND p.is_active = 1 ORDER BY r.id DESC LIMIT 6`);   // first name only
  res.json({ banners, sections, categories, arrivals: arrivals.map(r => ({ ...r, demo: !!r.demo, color: r.color || "#C9B79C", stock: Number(r.stock) })), reviews });
}));
module.exports = router;
