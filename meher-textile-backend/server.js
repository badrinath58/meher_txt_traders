// server.js — Express app entry point.
require("dotenv").config();
const express = require("express"), helmet = require("helmet"), cors = require("cors"), rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const { pool } = require("./src/db");
const { csrfGuard, requireCustomer } = require("./src/auth");
const app = express();
// Loud warnings in the logs when production is started with development leftovers (mock OTP, sandbox payments, weak secrets...).
if (process.env.NODE_ENV === "production") { const r = require("./src/configcheck").check(process.env); r.errors.forEach(m => console.error("CONFIG ERROR:", m)); r.warnings.forEach(m => console.warn("CONFIG WARNING:", m)); }

app.use(helmet());                                                          // safer HTTP headers
// Request log: method, path, status and time ONLY. Never the query string, body, cookies or headers, so no passwords, OTPs or personal data end up in logs.
app.use((req, res, next) => { const t = Date.now(); res.on("finish", () => { if (req.path !== "/api/health") console.log(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - t}ms`); }); next(); });                                                          // safer HTTP headers
app.use(cors({ origin: process.env.FRONTEND_ORIGIN, credentials: true }));  // only our website may call the API; credentials = allow the login cookie
app.use(express.json({ limit: "100kb" }));                                  // reject huge request bodies
app.use(cookieParser());                                                    // makes req.cookies available
app.use("/api", rateLimit({ windowMs: 60_000, max: 120 }));                 // basic API rate limiting
app.use("/api/webhooks", require("./src/routes/webhooks"));                 // provider callbacks: secret-protected, so before the CSRF check
app.use("/api", async (req, res, next) => { try { await require("./src/runtime").refresh(pool); } catch (e) { /* settings table not ready yet */ } next(); });   // admin-changeable switches, cached 30 s
app.use("/api", csrfGuard);                                                 // state-changing requests must carry the CSRF header

app.get("/api/health", async (req, res) => {                                // quick check that the DB is reachable
  try { await pool.query("SELECT 1"); res.json({ ok: true }); }
  catch { res.status(503).json({ ok: false }); }
});
app.use("/api/products", require("./src/routes/products"));
app.use("/api/delivery", require("./src/routes/delivery"));
app.use("/api/policies", require("./src/routes/policies"));
app.use("/api/sitemap.xml", require("./src/routes/seo"));
app.use("/api", require("./src/routes/storefront"));                        // shop listing, pages, contact, newsletter (public)
app.use("/api/home", require("./src/routes/home"));
app.use("/api/auth", require("./src/routes/auth"));
app.use("/api/me", requireCustomer, require("./src/routes/me"));
app.use("/api/checkout", requireCustomer, require("./src/routes/checkout"));
app.use("/api/admin", require("./src/routes/admin"));
// Daily clean-up (Vercel cron): frees stock held by abandoned payments. Protected by a secret so only the scheduler can call it.
app.get("/api/internal/release-expired", async (req, res, next) => {
  try {
    if (!process.env.CRON_SECRET || req.get("Authorization") !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: "Not allowed" });
    const released = await require("./src/payments/settle").reconcileAndRelease();
    const refunds = await require("./src/refunds").syncPendingRefunds(), sent = await require("./src/notifications").flush(50), digest = await require("./src/alerts").emailDigest(require("./src/db").pool);      // retry unfinished refunds, send queued messages
    res.json({ released, refundsChecked: refunds, messagesProcessed: sent, summaryEmails: digest });
  } catch (e) { next(e); }
});

app.use((req, res) => res.status(404).json({ error: "Not found" }));
// Central error handler: log the real error on the server, send a safe message to the client.
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong" });
});

if (require.main === module) app.listen(process.env.PORT || 4000, () => console.log("API running"));
module.exports = app; // exported so Vercel (serverless) and tests can reuse the app
