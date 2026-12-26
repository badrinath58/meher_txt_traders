// routes/stock.js — finished-garment inventory and raw materials. Needs the stock.manage permission (Super Admin always passes).
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap, requireSuperAdmin, requirePermission } = require("../auth");
const { logAudit } = require("../audit");
const { http, applyChange, checkMovement } = require("../stockmath");
const { notifyBackInStock, flushSafe } = require("../notifications");
const { skuOk, moneyOk } = require("../validate");
const router = express.Router();
const need = requirePermission("stock.manage");

router.get("/inventory", need, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT v.id AS variant_id, p.name, v.sku, v.color, v.size, i.quantity, i.reserved_qty, i.cost_price, i.location, i.reorder_level,
            (i.quantity - i.reserved_qty <= i.reorder_level) AS low, (i.quantity - i.reserved_qty <= 0) AS out_of_stock
       FROM inventory i JOIN product_variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id ORDER BY p.name, v.color, v.size LIMIT 500`);
  res.json({ inventory: rows });
}));
// Stock adjustment / damaged / customer-return. Row is LOCKED (FOR UPDATE) so two staff cannot race each other.
router.post("/inventory/adjust", need, wrap(async (req, res) => {
  const variantId = Number(req.body.variant_id), change = Number(req.body.change), type = req.body.type || "adjustment";
  checkMovement(type, change);
  const note = String(req.body.note || "").slice(0, 255);
  if (!note) throw http(400, "Please write a reason");
  const qty = await withTransaction(async conn => {
    const [[row]] = await conn.query("SELECT quantity, reserved_qty FROM inventory WHERE variant_id = ? FOR UPDATE", [variantId]);
    if (!row) throw http(404, "Variant not found");
    const next = applyChange(row.quantity, row.reserved_qty, change);                // throws if it would oversell
    await conn.query("UPDATE inventory SET quantity = ? WHERE variant_id = ?", [next, variantId]);
    if (row.quantity - row.reserved_qty <= 0 && next - row.reserved_qty > 0) await notifyBackInStock(conn, variantId);   // sold out -> available: alert opted-in wishlist customers
    await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, note, created_by) VALUES (?,?,?,?,?)", [variantId, type, change, note, req.staff.id]);
    return next;
  });
  await logAudit(req, "stock.adjust", "variant", variantId, { type, change });
  await flushSafe();
  res.json({ quantity: qty });
}));
router.post("/inventory/transfer", need, wrap(async (req, res) => {            // stock transfer = change of storage location
  const location = String(req.body.location || "").trim().slice(0, 80); if (!location) throw http(400, "Enter the new location");
  const variantId = Number(req.body.variant_id);
  await withTransaction(async conn => {
    const [[row]] = await conn.query("SELECT location FROM inventory WHERE variant_id = ? FOR UPDATE", [variantId]); if (!row) throw http(404, "Variant not found");
    await conn.query("UPDATE inventory SET location = ? WHERE variant_id = ?", [location, variantId]);
    await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, note, created_by) VALUES (?,'transfer',0,?,?)", [variantId, `${row.location || "-"} to ${location}`, req.staff.id]);
  });
  res.json({ ok: true });
}));
router.patch("/inventory/:variantId/cost", requireSuperAdmin, wrap(async (req, res) => {   // cost prices are Super Admin only
  const cost = Number(req.body.cost_price); if (!moneyOk(cost)) throw http(400, "Enter a valid cost price");
  await pool.query("UPDATE inventory SET cost_price = ? WHERE variant_id = ?", [cost, Number(req.params.variantId)]); await logAudit(req, "stock.cost", "variant", Number(req.params.variantId)); res.json({ ok: true });
}));
router.get("/inventory/:variantId/history", need, wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT type, qty_change, ref_type, ref_id, note, created_at FROM inventory_transactions WHERE variant_id = ? ORDER BY id DESC LIMIT 100", [Number(req.params.variantId)]);
  res.json({ history: rows });
}));
router.get("/inventory-valuation", need, wrap(async (req, res) => {              // value = quantity x cost price
  const [rows] = await pool.query(
    `SELECT c.name AS category, SUM(i.quantity) AS units, SUM(i.quantity * i.cost_price) AS value
       FROM inventory i JOIN product_variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id JOIN categories c ON c.id = p.category_id GROUP BY c.id ORDER BY value DESC`);
  res.json({ byCategory: rows, total: rows.reduce((s, r) => s + Number(r.value), 0) });
}));

// ----- raw materials -----
router.get("/raw-materials", need, wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT r.*, m.name AS merchant, (r.quantity <= r.reorder_threshold) AS low FROM raw_materials r LEFT JOIN merchants m ON m.id = r.merchant_id ORDER BY r.name LIMIT 500");
  res.json({ items: rows });
}));
router.post("/raw-materials", need, wrap(async (req, res) => {
  const b = req.body, qty = Number(b.quantity || 0), price = Number(b.purchase_price || 0), th = Number(b.reorder_threshold || 0);
  if (!skuOk(b.sku) || String(b.name || "").trim().length < 2) throw http(400, "Enter a SKU and a name");
  if (!["fabric", "button", "zipper", "thread", "packaging", "other"].includes(b.category)) throw http(400, "Choose a category");
  if (!String(b.unit || "").trim()) throw http(400, "Enter the unit (metre, piece, kg...)");
  if (!(qty >= 0) || !(th >= 0) || !moneyOk(price)) throw http(400, "Quantity, threshold and price must not be negative");
  try {
    const [r] = await pool.query("INSERT INTO raw_materials (sku, name, category, merchant_id, purchase_price, quantity, unit, storage_location, reorder_threshold, purchase_date) VALUES (?,?,?,?,?,?,?,?,?,CURDATE())",
      [b.sku, b.name.trim(), b.category, b.merchant_id ? Number(b.merchant_id) : null, price, qty, b.unit.trim(), b.storage_location || null, th]);
    await logAudit(req, "raw.create", "raw_material", r.insertId); res.status(201).json({ id: r.insertId });
  } catch (e) { if (e.code === "ER_DUP_ENTRY") throw http(409, "That SKU already exists"); throw e; }
}));
router.post("/raw-materials/:id/adjust", need, wrap(async (req, res) => {          // e.g. fabric used in cutting, or a stock-take correction
  const id = Number(req.params.id), change = Number(req.body.change), note = String(req.body.note || "").trim();
  if (!isFinite(change) || change === 0 || !note) throw http(400, "Enter a change and a reason");
  await withTransaction(async conn => {
    const [[r]] = await conn.query("SELECT quantity FROM raw_materials WHERE id = ? FOR UPDATE", [id]); if (!r) throw http(404, "Item not found");
    if (Number(r.quantity) + change < 0) throw http(409, "Not enough stock for this change");
    await conn.query("UPDATE raw_materials SET quantity = quantity + ? WHERE id = ?", [change, id]);
  });
  await logAudit(req, "raw.adjust", "raw_material", id, { change, note: note.slice(0, 100) }); res.json({ ok: true });
}));
module.exports = router;
