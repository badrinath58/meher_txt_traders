// routes/merchants.js — merchants, incoming stock (purchases), and payments. Needs the merchants.manage permission.
const express = require("express");
const { pool, withTransaction } = require("../db");
const { wrap, requirePermission } = require("../auth");
const { logAudit } = require("../audit");
const { http } = require("../stockmath");
const { notifyBackInStock, flushSafe } = require("../notifications");
const { emailOk, phoneOk, moneyOk } = require("../validate");
const { privateReady, signPrivateUpload, signPrivateDownload } = require("../storage");
const router = express.Router();
router.use("/merchants", requirePermission("merchants.manage"));
router.use("/purchases", requirePermission("merchants.manage"));
router.use("/merchant-payments", requirePermission("merchants.manage"));
const round2 = n => Math.round(n * 100) / 100;
// Outstanding balance = everything bought minus everything paid (computed, never typed in)
const OWED = "(SELECT COALESCE(SUM(total_amount),0) FROM merchant_purchases WHERE merchant_id = m.id) - (SELECT COALESCE(SUM(amount),0) FROM merchant_payments WHERE merchant_id = m.id)";

router.get("/merchants", wrap(async (req, res) => {
  const [rows] = await pool.query(`SELECT m.id, m.merchant_code, m.name, m.business_name, m.phone, m.email, m.gstin, m.is_active, (${OWED}) AS outstanding FROM merchants m ORDER BY m.name`);
  res.json({ merchants: rows });
}));
router.post("/merchants", wrap(async (req, res) => {
  const b = req.body; if (String(b.name || "").trim().length < 2) throw http(400, "Enter the merchant name");
  if (b.phone && !phoneOk(b.phone)) throw http(400, "Enter a valid 10-digit phone number");
  if (b.email && !emailOk(b.email)) throw http(400, "Enter a valid email");
  if (b.gstin && !/^[0-9A-Za-z]{15}$/.test(b.gstin)) throw http(400, "GSTIN must be 15 letters/numbers");
  const id = await withTransaction(async conn => {
    const [r] = await conn.query("INSERT INTO merchants (merchant_code, name, business_name, phone, email, address, gstin, bank_details) VALUES (?,?,?,?,?,?,?,?)",
      ["TMP" + Date.now(), b.name.trim(), b.business_name || null, b.phone || null, b.email || null, b.address || null, b.gstin ? b.gstin.toUpperCase() : null, b.bank_details || null]);
    await conn.query("UPDATE merchants SET merchant_code = ? WHERE id = ?", ["MER-" + String(r.insertId).padStart(4, "0"), r.insertId]); // readable Merchant ID
    return r.insertId;
  });
  await logAudit(req, "merchant.create", "merchant", id); res.status(201).json({ id });
}));
router.patch("/merchants/:id", wrap(async (req, res) => {
  const id = Number(req.params.id), [[old]] = await pool.query("SELECT name, business_name, phone, email, address, gstin, bank_details, is_active FROM merchants WHERE id = ?", [id]); if (!old) throw http(404, "Merchant not found");
  const b = { ...old, ...req.body };
  if (String(b.name || "").trim().length < 2) throw http(400, "Enter the merchant name");
  if (b.phone && !phoneOk(b.phone)) throw http(400, "Enter a valid 10-digit phone number");
  if (b.email && !emailOk(b.email)) throw http(400, "Enter a valid email");
  if (b.gstin && !/^[0-9A-Za-z]{15}$/.test(b.gstin)) throw http(400, "GSTIN must be 15 letters/numbers");
  await pool.query("UPDATE merchants SET name = ?, business_name = ?, phone = ?, email = ?, address = ?, gstin = ?, bank_details = ?, is_active = ? WHERE id = ?",
    [String(b.name).trim(), b.business_name || null, b.phone || null, b.email || null, b.address || null, b.gstin ? String(b.gstin).toUpperCase() : null, b.bank_details || null, b.is_active ? 1 : 0, id]);
  await logAudit(req, "merchant.update", "merchant", id); res.json({ ok: true });
}));
router.get("/merchants/:id/statement", wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[m]] = await pool.query(`SELECT m.*, (${OWED}) AS outstanding FROM merchants m WHERE m.id = ?`, [id]); if (!m) throw http(404, "Merchant not found");
  const [purchases] = await pool.query("SELECT id, invoice_no, purchase_date, total_amount, status FROM merchant_purchases WHERE merchant_id = ? ORDER BY purchase_date DESC, id DESC", [id]);
  const [payments] = await pool.query("SELECT amount, paid_on, method, txn_reference FROM merchant_payments WHERE merchant_id = ? ORDER BY paid_on DESC, id DESC", [id]);
  const [supplied] = await pool.query(`SELECT COALESCE(r.name, CONCAT(pr.name, ' ', v.color, ' ', v.size)) AS item, ROUND(SUM(i.qty_accepted), 3) AS accepted, MAX(p.purchase_date) AS last_purchase
      FROM merchant_purchase_items i JOIN merchant_purchases p ON p.id = i.purchase_id LEFT JOIN raw_materials r ON r.id = i.raw_material_id LEFT JOIN product_variants v ON v.id = i.variant_id LEFT JOIN products pr ON pr.id = v.product_id
      WHERE p.merchant_id = ? GROUP BY item ORDER BY last_purchase DESC LIMIT 100`, [id]);          // what this merchant has supplied to us
  res.json({ merchant: m, purchases, payments, supplied });
}));

router.get("/purchases", wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT p.id, m.name AS merchant, (p.invoice_file_url IS NOT NULL) AS has_invoice, p.invoice_no, p.purchase_date, p.total_amount, p.status FROM merchant_purchases p JOIN merchants m ON m.id = p.merchant_id ORDER BY p.id DESC LIMIT 100");
  res.json({ purchases: rows });
}));
// Supplier invoice files: uploaded straight to a PRIVATE bucket, opened only through a short-lived signed link
router.post("/purchases/invoice-upload", wrap(async (req, res) => {
  if (!privateReady()) throw http(501, "Invoice file storage is not configured (S3_PRIVATE_BUCKET)");
  res.json(await signPrivateUpload(req.body.contentType, Number(req.body.size)));
}));
router.get("/purchases/:id/invoice-link", wrap(async (req, res) => {
  const [[p]] = await pool.query("SELECT invoice_file_url FROM merchant_purchases WHERE id = ?", [Number(req.params.id)]);
  if (!p || !p.invoice_file_url) throw http(404, "No invoice file for this purchase");
  if (!p.invoice_file_url.startsWith("private:")) return res.json({ url: p.invoice_file_url });
  if (!privateReady()) throw http(501, "Invoice file storage is not configured"); res.json({ url: await signPrivateDownload(p.invoice_file_url.slice(8)) });
}));
// Lines of one purchase (the screen asks about rejected quantities line by line)
router.get("/purchases/:id", wrap(async (req, res) => {
  const [items] = await pool.query(
    `SELECT i.id, i.qty_received, COALESCE(r.name, CONCAT(p.name, ' ', v.color, ' ', v.size)) AS name FROM merchant_purchase_items i
       LEFT JOIN raw_materials r ON r.id = i.raw_material_id LEFT JOIN product_variants v ON v.id = i.variant_id LEFT JOIN products p ON p.id = v.product_id WHERE i.purchase_id = ?`, [Number(req.params.id)]);
  res.json({ items });
}));
// Record goods arriving. Stock is NOT changed yet: it changes only when the goods are inspected and accepted (next route).
router.post("/purchases", wrap(async (req, res) => {
  const b = req.body, items = Array.isArray(b.items) ? b.items : [];
  if (!String(b.invoice_no || "").trim() || !/^\d{4}-\d{2}-\d{2}$/.test(b.purchase_date || "")) throw http(400, "Enter the invoice number and purchase date");
  if (!items.length || items.length > 100) throw http(400, "Add between 1 and 100 items");
  const invoiceKey = String(b.invoice_file_key || ""); if (invoiceKey && !/^invoices\/[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(invoiceKey)) throw http(400, "Invalid invoice file");
  let total = 0;
  for (const it of items) {
    const isRaw = Number.isInteger(Number(it.raw_material_id)) && it.raw_material_id, isVar = Number.isInteger(Number(it.variant_id)) && it.variant_id;
    if (!!isRaw === !!isVar) throw http(400, "Each line needs either a raw material or a garment variant");
    const q = Number(it.qty_received), p = Number(it.unit_price);
    if (!(q > 0) || !moneyOk(p)) throw http(400, "Quantity must be above 0 and price a valid amount");
    if (isVar && !Number.isInteger(q)) throw http(400, "Garment quantities must be whole numbers");
    total += q * p;
  }
  try {
    const id = await withTransaction(async conn => {
      const [r] = await conn.query("INSERT INTO merchant_purchases (merchant_id, invoice_no, purchase_date, total_amount, invoice_file_url, created_by) VALUES (?,?,?,?,?,?)",
        [Number(b.merchant_id), b.invoice_no.trim(), b.purchase_date, round2(total), invoiceKey ? "private:" + invoiceKey : null, req.staff.id]);   // total is calculated by the server
      for (const it of items) await conn.query("INSERT INTO merchant_purchase_items (purchase_id, raw_material_id, variant_id, qty_received, unit_price) VALUES (?,?,?,?,?)",
        [r.insertId, it.raw_material_id || null, it.variant_id || null, Number(it.qty_received), Number(it.unit_price)]);
      return r.insertId;
    });
    await logAudit(req, "purchase.create", "purchase", id); res.status(201).json({ id, total: round2(total) });
  } catch (e) { if (e.code === "ER_DUP_ENTRY") throw http(409, "This invoice number is already recorded for this merchant"); throw e; }
}));
// Quality inspection + acceptance. ONLY accepted quantities enter stock, and a purchase can be accepted just once.
router.post("/purchases/:id/accept", wrap(async (req, res) => {
  const id = Number(req.params.id), rejects = new Map((req.body.items || []).map(i => [Number(i.id), Number(i.qty_rejected || 0)]));
  await withTransaction(async conn => {
    const [[p]] = await conn.query("SELECT status FROM merchant_purchases WHERE id = ? FOR UPDATE", [id]);
    if (!p) throw http(404, "Purchase not found"); if (p.status === "accepted") throw http(409, "This purchase was already accepted");
    const [items] = await conn.query("SELECT id, raw_material_id, variant_id, qty_received FROM merchant_purchase_items WHERE purchase_id = ?", [id]);
    for (const it of items) {
      const rej = rejects.get(it.id) || 0, rec = Number(it.qty_received);
      if (!(rej >= 0 && rej <= rec)) throw http(400, "Rejected quantity cannot be more than received");
      const acc = rec - rej;
      await conn.query("UPDATE merchant_purchase_items SET qty_accepted = ?, qty_rejected = ? WHERE id = ?", [acc, rej, it.id]);
      if (acc > 0 && it.raw_material_id) await conn.query("UPDATE raw_materials SET quantity = quantity + ? WHERE id = ?", [acc, it.raw_material_id]);
      if (acc > 0 && it.variant_id) {
        const [[before]] = await conn.query("SELECT quantity - reserved_qty AS a FROM inventory WHERE variant_id = ? FOR UPDATE", [it.variant_id]);
        await conn.query("UPDATE inventory SET quantity = quantity + ? WHERE variant_id = ?", [acc, it.variant_id]);
        if (before && before.a <= 0) await notifyBackInStock(conn, it.variant_id);
        await conn.query("INSERT INTO inventory_transactions (variant_id, type, qty_change, ref_type, ref_id, note, created_by) VALUES (?,'purchase',?,'merchant_purchase',?,'Accepted from merchant',?)", [it.variant_id, acc, id, req.staff.id]);
      }
    }
    await conn.query("UPDATE merchant_purchases SET status = 'accepted' WHERE id = ?", [id]);
  });
  await logAudit(req, "purchase.accept", "purchase", id); await flushSafe(); res.json({ ok: true });
}));

// Payments (partial payments allowed). The merchant row is locked so two payments cannot overpay together.
router.post("/merchant-payments", wrap(async (req, res) => {
  const b = req.body, amount = Number(b.amount), merchantId = Number(b.merchant_id);
  if (!(amount > 0) || !moneyOk(amount) || !/^\d{4}-\d{2}-\d{2}$/.test(b.paid_on || "")) throw http(400, "Enter a valid amount and payment date");
  await withTransaction(async conn => {
    await conn.query("SELECT id FROM merchants WHERE id = ? FOR UPDATE", [merchantId]);
    const [[o]] = await conn.query(`SELECT (${OWED.replace(/m\.id/g, "?")}) AS owed`, [merchantId, merchantId]);
    if (amount > Number(o.owed) + 0.001) throw http(409, `Payment is more than the outstanding balance (${Number(o.owed).toFixed(2)})`);
    await conn.query("INSERT INTO merchant_payments (merchant_id, purchase_id, amount, paid_on, method, txn_reference, created_by) VALUES (?,?,?,?,?,?,?)",
      [merchantId, b.purchase_id ? Number(b.purchase_id) : null, amount, b.paid_on, b.method || null, b.txn_reference || null, req.staff.id]);
  });
  await logAudit(req, "merchant.payment", "merchant", merchantId, { amount }); res.status(201).json({ ok: true });
}));
module.exports = router;
