// routes/storefront-admin.js — staff tools for the storefront: customer accounts, review moderation, editable pages, contact messages.
// Mounted inside admin.js (requireStaff already ran). Pages are Super Admin only; the rest need the customers.manage permission.
const express = require("express");
const { pool } = require("../db");
const { wrap, requireSuperAdmin, requirePermission } = require("../auth");
const { logAudit } = require("../audit");
const { http } = require("../stockmath");
const { escapeLike } = require("../shopquery");
const router = express.Router();
const need = requirePermission("customers.manage");

// ----- customers -----
router.get("/customers", need, wrap(async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 60), like = `%${escapeLike(q)}%`;
  const [rows] = await pool.query(`SELECT c.id, c.name, c.email, c.phone, c.email_verified, c.phone_verified, c.is_active, c.created_at,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.confirmed_at IS NOT NULL) AS orders FROM customers c
      ${q ? "WHERE c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?" : ""} ORDER BY c.id DESC LIMIT 100`, q ? [like, like, like] : []);
  res.json({ customers: rows });
}));
// Deactivating signs the customer out on their next click (their account is re-checked on every request)
router.patch("/customers/:id/active", need, wrap(async (req, res) => {
  const id = Number(req.params.id), active = req.body.active ? 1 : 0;
  const [r] = await pool.query("UPDATE customers SET is_active = ? WHERE id = ?", [active, id]); if (!r.affectedRows) throw http(404, "Customer not found");
  await logAudit(req, active ? "customer.activate" : "customer.deactivate", "customer", id); res.json({ ok: true });
}));

// ----- review moderation: new reviews wait here until a person approves them -----
router.get("/reviews", need, wrap(async (req, res) => {
  const where = req.query.status === "approved" ? "WHERE r.is_approved = 1" : req.query.status === "all" ? "" : "WHERE r.is_approved = 0";
  const [rows] = await pool.query(`SELECT r.id, r.rating, r.body, r.is_approved, r.created_at, p.name AS product, c.name AS customer FROM product_reviews r JOIN products p ON p.id = r.product_id JOIN customers c ON c.id = r.customer_id ${where} ORDER BY r.id DESC LIMIT 100`);
  res.json({ reviews: rows });
}));
router.patch("/reviews/:id", need, wrap(async (req, res) => {
  await pool.query("UPDATE product_reviews SET is_approved = ? WHERE id = ?", [req.body.approved ? 1 : 0, Number(req.params.id)]);
  await logAudit(req, req.body.approved ? "review.approve" : "review.hide", "review", Number(req.params.id)); res.json({ ok: true });
}));
router.delete("/reviews/:id", need, wrap(async (req, res) => { await pool.query("DELETE FROM product_reviews WHERE id = ?", [Number(req.params.id)]); await logAudit(req, "review.delete", "review", Number(req.params.id)); res.json({ ok: true }); }));

// ----- editable pages (Super Admin) -----
router.get("/pages", requireSuperAdmin, wrap(async (req, res) => { const [rows] = await pool.query("SELECT slug, title, body, updated_at FROM pages ORDER BY slug"); res.json({ pages: rows }); }));
router.put("/pages/:slug", requireSuperAdmin, wrap(async (req, res) => {
  const title = String(req.body.title || "").trim(), body = String(req.body.body || "").trim();
  if (!title || title.length > 120 || !body || body.length > 20000) throw http(400, "Enter a title (up to 120 characters) and text (up to 20000)");
  const [r] = await pool.query("UPDATE pages SET title = ?, body = ? WHERE slug = ?", [title, body, req.params.slug]); if (!r.affectedRows) throw http(404, "Page not found");
  await logAudit(req, "page.update", "page", null, { slug: req.params.slug }); res.json({ ok: true });
}));

// ----- messages from the contact form -----
router.get("/contact-messages", need, wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT id, name, email, phone, message, status, created_at FROM contact_messages ORDER BY status = 'done', id DESC LIMIT 100"); res.json({ messages: rows });
}));
router.patch("/contact-messages/:id", need, wrap(async (req, res) => { await pool.query("UPDATE contact_messages SET status = 'done' WHERE id = ?", [Number(req.params.id)]); res.json({ ok: true }); }));
module.exports = router;
