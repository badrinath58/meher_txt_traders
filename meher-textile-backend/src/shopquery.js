// shopquery.js — turns the shop page's filters into a safe SQL WHERE and ORDER BY. Pure functions (no database), unit-tested.
// Every filter value becomes a "?" parameter. Sort choices and everything else that goes into SQL TEXT comes from fixed whitelists.
const { effective } = require("./pricing");
const EFF = effective("p.selling_price", "p.category_id");            // the price after any running sale
const SORTS = { newest: "p.id DESC", price_asc: "price ASC, p.id DESC", price_desc: "price DESC, p.id DESC", popular: "sold DESC, p.id DESC", rating: "rating DESC, reviews DESC, p.id DESC" };
const num = v => { const n = Number(v); return v !== undefined && v !== "" && Number.isFinite(n) && n >= 0 ? n : null; };
const word = (v, max) => { const s = String(v || "").trim(); return s && s.length <= max ? s : ""; };

function parseShop(q) {
  const page = Math.max(1, Math.floor(Number(q.page)) || 1);
  return { search: word(q.q, 60), category: /^[a-z0-9-]{1,100}$/.test(q.category || "") ? q.category : "", min: num(q.min), max: num(q.max), size: /^[A-Za-z0-9]{1,10}$/.test(q.size || "") ? q.size : "",
    color: word(q.color, 40), brand: word(q.brand, 60), inStock: q.stock === "1", sort: SORTS[q.sort] ? q.sort : "newest", page, limit: 24 };
}
const escapeLike = s => s.replace(/[\\%_]/g, c => "\\" + c);                     // so a typed % or _ is just a letter, not a wildcard
function buildWhere(f) {
  const sql = ["p.is_active = 1", "c.is_active = 1"], args = [];
  if (f.search) { const like = `%${escapeLike(f.search)}%`; sql.push("(p.name LIKE ? OR c.name LIKE ? OR p.sku LIKE ?)"); args.push(like, like, like); }
  if (f.category) { sql.push("(c.slug = ? OR c.parent_id = (SELECT id FROM categories WHERE slug = ?))"); args.push(f.category, f.category); }   // a parent category includes its sub-categories
  if (f.min !== null) { sql.push(`${EFF} >= ?`); args.push(f.min); }
  if (f.max !== null) { sql.push(`${EFF} <= ?`); args.push(f.max); }
  if (f.brand) { sql.push("p.brand = ?"); args.push(f.brand); }
  const v = []; if (f.size) { v.push("v.size = ?"); args.push(f.size); } if (f.color) { v.push("v.color = ?"); args.push(f.color); } if (f.inStock) v.push("i.quantity - i.reserved_qty > 0");
  if (v.length) sql.push(`EXISTS (SELECT 1 FROM product_variants v JOIN inventory i ON i.variant_id = v.id WHERE v.product_id = p.id AND v.is_active = 1 AND ${v.join(" AND ")})`);   // size + colour + stock must match the SAME variant
  return { sql: sql.join(" AND "), args };
}
// The fields a product card needs (shared by the shop page, the homepage and "related products")
const CARD_FIELDS = `p.id, p.slug, p.name, c.name AS cat, ${EFF} AS price, p.mrp, (p.is_demo = 1) AS demo,
  (SELECT color_hex FROM product_variants WHERE product_id = p.id AND is_active = 1 ORDER BY id LIMIT 1) AS color,
  (SELECT url FROM product_images WHERE product_id = p.id ORDER BY (view_type = 'front') DESC, sort_order, id LIMIT 1) AS image,
  (SELECT COALESCE(SUM(i.quantity - i.reserved_qty), 0) FROM product_variants v JOIN inventory i ON i.variant_id = v.id WHERE v.product_id = p.id AND v.is_active = 1) AS stock,
  (SELECT ROUND(AVG(r.rating), 1) FROM product_reviews r WHERE r.product_id = p.id AND r.is_approved = 1) AS rating,
  (SELECT COUNT(*) FROM product_reviews r WHERE r.product_id = p.id AND r.is_approved = 1) AS reviews,
  (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id JOIN orders o ON o.id = oi.order_id WHERE v.product_id = p.id AND o.confirmed_at IS NOT NULL AND o.status <> 'cancelled') AS sold`;
const FROM = "FROM products p JOIN categories c ON c.id = p.category_id";
module.exports = { SORTS, parseShop, buildWhere, escapeLike, CARD_FIELDS, FROM };
