// routes/catalog.js — categories, products, images, homepage banners. Mounted inside admin.js (so requireStaff already ran).
// Who may do what (from the brief): products, prices, categories and banners = Super Admin. Managers only see stock.
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap, requireSuperAdmin, requirePermission } = require("../auth");
const { logAudit } = require("../audit");
const { http } = require("../stockmath");
const { notifyPriceDrop, flushSafe } = require("../notifications");
const { skuOk, hexOk, moneyOk, httpsUrlOk } = require("../validate");
const { checkUpload, signUpload, storageReady } = require("../storage");
const router = express.Router();
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const TAGS = ["new", "offer", "trend", "best", "featured"], VIEWS = ["front", "back", "side", "fabric", "other"];
const dup = (e, msg) => { if (e.code === "ER_DUP_ENTRY") throw http(409, msg); throw e; };   // friendly message for duplicates

// ----- categories -----
router.get("/categories", wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT id, parent_id, name, is_active FROM categories ORDER BY sort_order, name"); res.json({ categories: rows });
}));
router.post("/categories", requireSuperAdmin, wrap(async (req, res) => {
  const name = String(req.body.name || "").trim(); if (name.length < 2 || name.length > 80) throw http(400, "Enter a category name");
  const parent = req.body.parent_id ? Number(req.body.parent_id) : null;
  try { const [r] = await pool.query("INSERT INTO categories (parent_id, name, slug) VALUES (?,?,?)", [parent, name, slug(name)]);
    await logAudit(req, "category.create", "category", r.insertId); res.status(201).json({ id: r.insertId }); }
  catch (e) { dup(e, "That category already exists"); }
}));
router.patch("/categories/:id", requireSuperAdmin, wrap(async (req, res) => {
  const { name, is_active } = req.body;
  if (name !== undefined) await pool.query("UPDATE categories SET name = ? WHERE id = ?", [String(name).trim().slice(0, 80), Number(req.params.id)]);
  if (is_active !== undefined) await pool.query("UPDATE categories SET is_active = ? WHERE id = ?", [is_active ? 1 : 0, Number(req.params.id)]);
  await logAudit(req, "category.update", "category", Number(req.params.id)); res.json({ ok: true });
}));

// ----- products -----
router.get("/products", requirePermission("stock.manage"), wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT p.id, p.sku, p.name, c.name AS category, p.mrp, p.selling_price, p.is_active, p.is_demo,
            COALESCE(SUM(i.quantity), 0) AS stock, (SELECT GROUP_CONCAT(tag) FROM product_tags WHERE product_id = p.id) AS tags
       FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN product_variants v ON v.product_id = p.id LEFT JOIN inventory i ON i.variant_id = v.id
      GROUP BY p.id ORDER BY p.id DESC LIMIT 300`);
  res.json({ products: rows });
}));
// Create a product with all its colour/size variants and opening stock in ONE transaction.
router.post("/products", requireSuperAdmin, wrap(async (req, res) => {
  const b = req.body, price = Number(b.selling_price), mrp = Number(b.mrp), gst = b.gst_rate === "" || b.gst_rate == null ? null : Number(b.gst_rate);
  if (!skuOk(b.sku)) throw http(400, "SKU: 3-40 letters, numbers or dashes");
  if (String(b.name || "").trim().length < 2) throw http(400, "Enter a product name");
  if (!Number.isInteger(Number(b.category_id))) throw http(400, "Choose a category");
  if (!moneyOk(mrp) || !moneyOk(price) || mrp <= 0 || price <= 0 || price > mrp) throw http(400, "Prices must be positive, and the selling price cannot exceed the MRP");
  if (gst !== null && !(gst >= 0 && gst <= 100)) throw http(400, "GST rate must be between 0 and 100");
  const vs = Array.isArray(b.variants) ? b.variants : [];
  if (!vs.length || vs.length > 60) throw http(400, "Add between 1 and 60 colour/size variants");
  for (const v of vs) {
    if (!String(v.color || "").trim() || !hexOk(v.hex) || !String(v.size || "").trim()) throw http(400, "Each variant needs a colour, a #RRGGBB colour code and a size");
    if (!Number.isInteger(Number(v.qty)) || v.qty < 0 || v.qty > 100000 || !moneyOk(Number(v.cost))) throw http(400, "Variant quantity must be a whole number and cost a valid amount");
  }
  const tags = (b.tags || []).filter(t => TAGS.includes(t));
  try {
    const id = await withTransaction(async conn => {
      const [p] = await conn.query("INSERT INTO products (category_id, sku, slug, name, description, brand, mrp, selling_price, gst_rate) VALUES (?,?,?,?,?,?,?,?,?)",
        [Number(b.category_id), b.sku, slug(b.name + "-" + b.sku), b.name.trim(), b.description || null, b.brand || null, mrp, price, gst]);
      for (const v of vs) {
        const code = String(v.color).replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6);
        const [r] = await conn.query("INSERT INTO product_variants (product_id, sku, color, color_hex, size) VALUES (?,?,?,?,?)", [p.insertId, `${b.sku}-${code}-${v.size}`, v.color.trim(), v.hex, String(v.size).trim()]);
        await conn.query("INSERT INTO inventory (variant_id, quantity, cost_price, location) VALUES (?,?,?,?)", [r.insertId, Number(v.qty), Number(v.cost), b.location || null]);
        if (Number(v.qty) > 0) await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, note, created_by) VALUES (?,'adjustment',?,'Opening stock',?)", [r.insertId, Number(v.qty), req.staff.id]);
      }
      for (const t of tags) await conn.query("INSERT INTO product_tags (product_id, tag) VALUES (?,?)", [p.insertId, t]);
      return p.insertId;
    });
    await logAudit(req, "product.create", "product", id); res.status(201).json({ id });
  } catch (e) { dup(e, "That SKU (or a variant of it) already exists"); }
}));
// One product with its variants, for the edit screen
router.get("/products/:id", requireSuperAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[p]] = await pool.query("SELECT id, category_id, sku, name, description, brand, mrp, selling_price, gst_rate, is_active, (SELECT GROUP_CONCAT(tag) FROM product_tags WHERE product_id = products.id) AS tags FROM products WHERE id = ?", [id]); if (!p) throw http(404, "Product not found");
  const [variants] = await pool.query("SELECT v.id, v.sku, v.color, v.color_hex AS hex, v.size, v.is_active, v.price_override, i.quantity, i.cost_price FROM product_variants v JOIN inventory i ON i.variant_id = v.id WHERE v.product_id = ? ORDER BY v.color, v.size", [id]);
  const [images] = await pool.query("SELECT id, color, view_type, url FROM product_images WHERE product_id = ? ORDER BY sort_order, id", [id]);
  res.json({ product: p, variants, images });
}));
// One click: a "Gift voucher" product with one choice per amount. It is a digital product: no delivery, never discounted, and buying it issues a voucher code.
router.post("/gift-voucher-product", requireSuperAdmin, wrap(async (req, res) => {
  const amounts = [...new Set((Array.isArray(req.body.amounts) ? req.body.amounts : []).map(Number))].filter(a => Number.isInteger(a) && a >= 100 && a <= 50000).slice(0, 8);
  if (!amounts.length) throw http(400, "Enter amounts as whole rupees between 100 and 50000, for example 500, 1000, 2000");
  const [[old]] = await pool.query("SELECT id FROM products WHERE sku = 'GIFT-VOUCHER'"); if (old) throw http(409, "The gift voucher product already exists (edit it under Products)");
  const id = await withTransaction(async conn => {
    await conn.query("INSERT IGNORE INTO categories (name, slug) VALUES ('Gift vouchers', 'gift-vouchers')");
    const [[cat]] = await conn.query("SELECT id FROM categories WHERE slug = 'gift-vouchers'");
    const low = Math.min(...amounts), [p] = await conn.query("INSERT INTO products (category_id, sku, slug, name, description, mrp, selling_price, gst_rate, is_digital) VALUES (?, 'GIFT-VOUCHER', 'gift-voucher', 'Gift voucher', ?, ?, ?, NULL, 1)",
      [cat.id, "A gift voucher sent to you by email. Use it at checkout on anything in the shop.", low, low]);
    for (const a of amounts) {
      const [v] = await conn.query("INSERT INTO product_variants (product_id, sku, color, color_hex, size, price_override) VALUES (?, ?, 'Voucher', '#6B5344', ?, ?)", [p.insertId, `GIFT-VOUCHER-VOUCHER-Rs${a}`, `Rs${a}`, a]);
      await conn.query("INSERT INTO inventory (variant_id, quantity, cost_price) VALUES (?, 100000, 0)", [v.insertId]);
    }
    return p.insertId;
  });
  await logAudit(req, "gift_voucher_product.create", "product", id); res.status(201).json({ id });
}));
// Hide or show one colour/size (hidden variants stay in old orders but disappear from the shop)
router.patch("/variants/:id", requireSuperAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (req.body.is_active !== undefined) await pool.query("UPDATE product_variants SET is_active = ? WHERE id = ?", [req.body.is_active ? 1 : 0, id]);
  if (req.body.price_override !== undefined) {                              // a different price for ONE colour/size (empty = use the product's price)
    const v = req.body.price_override === null || req.body.price_override === "" ? null : Number(req.body.price_override);
    if (v !== null && !(v > 0 && moneyOk(v))) throw http(400, "Enter a valid price, or leave it empty to use the product price");
    await pool.query("UPDATE product_variants SET price_override = ? WHERE id = ?", [v, id]);
  }
  await logAudit(req, "variant.update", "variant", id); res.json({ ok: true });
}));
// Add one more colour/size to an existing product
router.post("/products/:id/variants", requireSuperAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id), v = req.body, qty = Number(v.qty), cost = Number(v.cost);
  const [[p]] = await pool.query("SELECT sku FROM products WHERE id = ?", [id]); if (!p) throw http(404, "Product not found");
  if (!String(v.color || "").trim() || !hexOk(v.hex) || !String(v.size || "").trim()) throw http(400, "Enter a colour, a #RRGGBB colour code and a size");
  if (!Number.isInteger(qty) || qty < 0 || qty > 100000 || !moneyOk(cost)) throw http(400, "Quantity must be a whole number and cost a valid amount");
  try {
    const vid = await withTransaction(async conn => {
      const code = String(v.color).replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6);
      const [r] = await conn.query("INSERT INTO product_variants (product_id, sku, color, color_hex, size) VALUES (?,?,?,?,?)", [id, `${p.sku}-${code}-${String(v.size).trim()}`, String(v.color).trim(), v.hex, String(v.size).trim()]);
      await conn.query("INSERT INTO inventory (variant_id, quantity, cost_price) VALUES (?,?,?)", [r.insertId, qty, cost]);
      if (qty > 0) await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, note, created_by) VALUES (?,'adjustment',?,'Opening stock',?)", [r.insertId, qty, req.staff.id]);
      return r.insertId;
    });
    await logAudit(req, "product.variant.add", "product", id); res.status(201).json({ id: vid });
  } catch (e) { dup(e, "That colour and size already exists for this product"); }
}));
router.patch("/products/:id", requireSuperAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[p]] = await pool.query("SELECT name, description, brand, mrp, selling_price, gst_rate, is_active FROM products WHERE id = ?", [id]); if (!p) throw http(404, "Product not found");
  const n = { ...p, ...req.body }, price = Number(n.selling_price), mrp = Number(n.mrp), gst = n.gst_rate === "" || n.gst_rate == null ? null : Number(n.gst_rate);
  if (gst !== null && !(gst >= 0 && gst <= 100)) throw http(400, "GST rate must be between 0 and 100");
  if (!moneyOk(price) || !moneyOk(mrp) || price <= 0 || price > mrp) throw http(400, "Selling price must be positive and not above the MRP");
  await pool.query("UPDATE products SET name = ?, description = ?, brand = ?, mrp = ?, selling_price = ?, gst_rate = ?, is_active = ? WHERE id = ?", [String(n.name).slice(0, 150), n.description, String(n.brand || "").trim().slice(0, 80) || null, mrp, price, gst, n.is_active ? 1 : 0, id]);
  if (Array.isArray(req.body.tags)) await withTransaction(async conn => {          // replace the tag set
    await conn.query("DELETE FROM product_tags WHERE product_id = ?", [id]);
    for (const t of req.body.tags.filter(t => TAGS.includes(t))) await conn.query("INSERT INTO product_tags (product_id, tag) VALUES (?,?)", [id, t]);
  });
  if (price < Number(p.selling_price)) await notifyPriceDrop(pool, id, String(n.name), Number(p.selling_price), price);   // opted-in wishlist customers only
  await logAudit(req, "product.update", "product", id, { price_changed: price !== Number(p.selling_price) }); await flushSafe(); res.json({ ok: true });
}));
router.delete("/products/:id", requireSuperAdmin, wrap(async (req, res) => {   // "remove" = hide, so old orders keep their history
  await pool.query("UPDATE products SET is_active = 0 WHERE id = ?", [Number(req.params.id)]); await logAudit(req, "product.remove", "product", Number(req.params.id)); res.json({ ok: true });
}));
router.post("/products/:id/images", requireSuperAdmin, wrap(async (req, res) => {
  const { color, view_type, url } = req.body;
  if (!VIEWS.includes(view_type)) throw http(400, "Choose front, back, side, fabric or other");
  if (!httpsUrlOk(url)) throw http(400, "Image address must start with https://");
  const [r] = await pool.query("INSERT INTO product_images (product_id, color, view_type, url) VALUES (?,?,?,?)", [Number(req.params.id), color || null, view_type, url]);
  await logAudit(req, "product.image.add", "product", Number(req.params.id)); res.status(201).json({ id: r.insertId });
}));
router.delete("/product-images/:id", requireSuperAdmin, wrap(async (req, res) => { await pool.query("DELETE FROM product_images WHERE id = ?", [Number(req.params.id)]); res.json({ ok: true }); }));
// Step 1 of an upload: ask for a signed link. Step 2 (browser): PUT the file to it. Step 3: save the returned publicUrl with the route above.
router.post("/uploads/sign", requireSuperAdmin, wrap(async (req, res) => {
  checkUpload(req.body.contentType, Number(req.body.size));
  if (!storageReady()) throw http(501, "Image storage is not configured yet. Paste an https:// image address instead.");
  res.json(await signUpload(req.body.contentType, Number(req.body.size)));
}));

// ----- homepage banners (scheduled) -----
router.get("/banners", requireSuperAdmin, wrap(async (req, res) => { const [rows] = await pool.query("SELECT * FROM banners ORDER BY sort_order, id DESC"); res.json({ banners: rows }); }));
router.post("/banners", requireSuperAdmin, wrap(async (req, res) => {
  const b = req.body, title = String(b.title || "").trim(); if (!title) throw http(400, "Banner needs a title");
  if (b.image_url && !httpsUrlOk(b.image_url)) throw http(400, "Image address must start with https://");
  const [r] = await pool.query("INSERT INTO banners (title, subtitle, image_url, link_url, starts_at, ends_at, sort_order) VALUES (?,?,?,?,?,?,?)",
    [title.slice(0, 120), b.subtitle || null, b.image_url || null, b.link_url || null, b.starts_at || null, b.ends_at || null, Number(b.sort_order) || 0]);
  await logAudit(req, "banner.create", "banner", r.insertId); res.status(201).json({ id: r.insertId });
}));
router.patch("/banners/:id", requireSuperAdmin, wrap(async (req, res) => { await pool.query("UPDATE banners SET is_active = ? WHERE id = ?", [req.body.is_active ? 1 : 0, Number(req.params.id)]); res.json({ ok: true }); }));
router.delete("/banners/:id", requireSuperAdmin, wrap(async (req, res) => { await pool.query("DELETE FROM banners WHERE id = ?", [Number(req.params.id)]); res.json({ ok: true }); }));
module.exports = router;
