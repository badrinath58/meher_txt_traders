// routes/seo.js — sitemap for search engines: the home page plus every live product at its readable address (/p/<slug>).
const express = require("express");
const { pool } = require("../db");
const { wrap } = require("../auth");
const router = express.Router();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
router.get("/", wrap(async (req, res) => {
  const base = String(process.env.APP_BASE_URL || "").replace(/\/$/, "");
  if (!base) return res.status(503).type("text/plain").send("APP_BASE_URL is not set");
  const [rows] = await pool.query("SELECT slug, updated_at FROM products WHERE is_active = 1 AND is_demo = 0 ORDER BY id DESC LIMIT 5000");   // demo products never go into the sitemap
  const urls = [`<url><loc>${esc(base)}/</loc></url>`, ...rows.map(r => `<url><loc>${esc(base)}/p/${esc(r.slug)}</loc><lastmod>${new Date(r.updated_at).toISOString().slice(0, 10)}</lastmod></url>`)];
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`);
}));
module.exports = router;
