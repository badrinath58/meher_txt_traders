// routes/storefront.js — PUBLIC shop pages: product listing with filters, search suggestions, recommendations, editable pages,
// contact form and newsletter. No sign-in needed, so every input is validated and every value is a query parameter.
const express = require("express"), rateLimit = require("express-rate-limit"), crypto = require("crypto");
const { pool } = require("../db");
const { wrap } = require("../auth");
const { http } = require("../stockmath");
const { emailOk, phoneOk } = require("../validate");
const { parseShop, buildWhere, escapeLike, CARD_FIELDS, FROM, SORTS } = require("../shopquery");
const router = express.Router();
const tidy = r => ({ ...r, demo: !!r.demo, color: r.color || "#C9B79C", stock: Number(r.stock), sold: undefined });     // sold is only used for sorting
const ids = s => [...new Set(String(s || "").split(",").map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 8);

// The public half of the browser-push key pair (safe to share); the page needs it to subscribe
router.get("/push/key", (req, res) => res.json({ key: process.env.VAPID_PUBLIC_KEY || null }));
// Product listing: category, search, price, size, colour, stock, sort, pages of 24
router.get("/shop/products", wrap(async (req, res) => {
  const f = parseShop(req.query), w = buildWhere(f);
  const [rows] = await pool.query(`SELECT ${CARD_FIELDS} ${FROM} WHERE ${w.sql} ORDER BY ${SORTS[f.sort]} LIMIT ? OFFSET ?`, [...w.args, f.limit, (f.page - 1) * f.limit]);
  const [[t]] = await pool.query(`SELECT COUNT(*) AS n ${FROM} WHERE ${w.sql}`, w.args);
  res.json({ products: rows.map(tidy), total: t.n, page: f.page, pages: Math.max(1, Math.ceil(t.n / f.limit)) });
}));
// What the filter boxes offer
router.get("/shop/facets", wrap(async (req, res) => {
  const [categories] = await pool.query("SELECT id, parent_id, name, slug FROM categories WHERE is_active = 1 ORDER BY sort_order, name");
  const [sizes] = await pool.query("SELECT DISTINCT size FROM product_variants WHERE is_active = 1 ORDER BY FIELD(size,'S','M','L','XL','XXL'), size");
  const [colors] = await pool.query("SELECT DISTINCT color, color_hex AS hex FROM product_variants WHERE is_active = 1 ORDER BY color");
  const [brands] = await pool.query("SELECT DISTINCT brand FROM products WHERE is_active = 1 AND brand IS NOT NULL AND brand <> '' ORDER BY brand");
  const [[price]] = await pool.query("SELECT MIN(selling_price) AS lo, MAX(selling_price) AS hi FROM products WHERE is_active = 1");
  res.json({ categories, sizes: sizes.map(s => s.size), colors, brands: brands.map(b => b.brand), price });
}));
// Live search suggestions (typed text only ever goes in as a parameter, with % and _ made harmless)
router.get("/shop/suggest", wrap(async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 60); if (q.length < 2) return res.json({ products: [], categories: [] });
  const like = `%${escapeLike(q)}%`;
  const [products] = await pool.query("SELECT p.id, p.slug, p.name, c.name AS cat FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1 AND c.is_active = 1 AND p.name LIKE ? ORDER BY p.id DESC LIMIT 5", [like]);
  const [categories] = await pool.query("SELECT name, slug FROM categories WHERE is_active = 1 AND name LIKE ? LIMIT 3", [like]);
  res.json({ products, categories });
}));
// Cards for a list of product ids (the browser remembers "recently viewed" ids)
router.get("/shop/by-ids", wrap(async (req, res) => {
  const list = ids(req.query.ids); if (!list.length) return res.json({ products: [] });
  const [rows] = await pool.query(`SELECT ${CARD_FIELDS} ${FROM} WHERE p.is_active = 1 AND p.id IN (?) ORDER BY FIELD(p.id, ?)`, [list, list]);
  res.json({ products: rows.map(tidy) });
}));
// Recommended: best sellers from the categories of what the shopper viewed, topped up with best sellers overall
router.get("/shop/recommended", wrap(async (req, res) => {
  const seen = ids(req.query.ids), out = [];
  if (seen.length) {
    const [cats] = await pool.query("SELECT DISTINCT category_id FROM products WHERE id IN (?)", [seen]);
    if (cats.length) { const [r] = await pool.query(`SELECT ${CARD_FIELDS} ${FROM} WHERE p.is_active = 1 AND c.is_active = 1 AND p.category_id IN (?) AND p.id NOT IN (?) ORDER BY sold DESC, p.id DESC LIMIT 8`, [cats.map(c => c.category_id), seen]); out.push(...r); }
  }
  if (out.length < 8) { const have = [...seen, ...out.map(p => p.id)]; const [r] = await pool.query(`SELECT ${CARD_FIELDS} ${FROM} WHERE p.is_active = 1 AND c.is_active = 1 AND p.id NOT IN (?) ORDER BY sold DESC, p.id DESC LIMIT ?`, [have.length ? have : [0], 8 - out.length]); out.push(...r); }
  res.json({ products: out.map(tidy) });
}));

// Editable pages (about, shipping, returns, privacy, terms, faq, size-guide)
router.get("/pages/:slug", wrap(async (req, res) => {
  if (!/^[a-z0-9-]{1,40}$/.test(req.params.slug)) throw http(404, "Page not found");
  const [[p]] = await pool.query("SELECT slug, title, body FROM pages WHERE slug = ?", [req.params.slug]); if (!p) throw http(404, "Page not found"); res.json(p);
}));
// Contact form: limited to 5 per hour per address; a hidden "website" field catches simple bots
const slow = rateLimit({ windowMs: 3600_000, max: 5, standardHeaders: true, legacyHeaders: false, message: { error: "Too many messages. Please try again later." } });
router.post("/contact", slow, wrap(async (req, res) => {
  const b = req.body || {}, name = String(b.name || "").trim(), email = String(b.email || "").trim(), phone = String(b.phone || "").trim(), message = String(b.message || "").trim();
  if (b.website) return res.json({ ok: true });                                              // bots fill the hidden field: pretend it worked
  if (name.length < 2 || !emailOk(email) || (phone && !phoneOk(phone)) || message.length < 10 || message.length > 2000) throw http(400, "Please fill in your name, a valid email and a message of 10 to 2000 characters");
  await pool.query("INSERT INTO contact_messages (name, email, phone, message) VALUES (?,?,?,?)", [name.slice(0, 100), email, phone || null, message]);
  res.status(201).json({ ok: true });
}));
// Newsletter: the answer is the same whether or not the address was already subscribed
router.post("/newsletter", slow, wrap(async (req, res) => {
  const email = String((req.body || {}).email || "").trim().toLowerCase(); if (!emailOk(email)) throw http(400, "Enter a valid email address");
  await pool.query("INSERT INTO newsletter_subscribers (email, token) VALUES (?,?) ON DUPLICATE KEY UPDATE subscribed = 1", [email, crypto.randomBytes(16).toString("hex")]);
  res.json({ ok: true });
}));
router.get("/newsletter/unsubscribe", wrap(async (req, res) => {
  if (/^[a-f0-9]{32}$/.test(req.query.token || "")) await pool.query("UPDATE newsletter_subscribers SET subscribed = 0 WHERE token = ?", [req.query.token]);
  res.type("html").send("<!DOCTYPE html><meta charset=utf-8><title>Unsubscribed</title><p style='font:16px sans-serif;margin:40px'>You have been unsubscribed from our emails.</p>");
}));
module.exports = router;
