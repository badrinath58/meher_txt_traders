// doctor.js — run `npm run doctor` after filling .env. It checks everything the app needs and says what to fix, in plain words.
// Part 1 = needed to run at all. Part 2 = things to settle before real customers. It only READS: it never changes anything.
const fs = require("fs"), path = require("path");
try { require("dotenv").config(); } catch (e) { /* dotenv missing: npm install has not been run (reported below) */ }
let problems = 0;
const say = (ok, text, hint) => { console.log((ok ? "  OK   " : "  FIX  ") + text + (ok || !hint ? "" : "\n         -> " + hint)); if (!ok) problems++; };
const note = (text, hint) => console.log("  TODO " + text + (hint ? "\n         -> " + hint : ""));
(async () => {
  console.log("\n1. Needed to run");
  say(fs.existsSync(path.join(__dirname, "..", "node_modules", "express")), "packages are installed", "run: npm install");
  for (const k of ["DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME"]) say(!!process.env[k], `${k} is set`, "copy .env.example to .env and fill it in");
  for (const k of ["STAFF_JWT_SECRET", "CUSTOMER_JWT_SECRET"]) say((process.env[k] || "").length >= 32, `${k} has 32 or more characters`, `generate one: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`);
  say(process.env.STAFF_JWT_SECRET !== process.env.CUSTOMER_JWT_SECRET || !process.env.STAFF_JWT_SECRET, "the two secrets are different", "use a different value for each");
  let pool = null;
  try {
    ({ pool } = require("../src/db")); await pool.query("SELECT 1"); say(true, "the database answers");
    const [applied] = await pool.query("SELECT name FROM schema_migrations").catch(() => [[]]), have = new Set(applied.map(r => r.name));
    const files = fs.readdirSync(path.join(__dirname, "..", "db", "migrations")).filter(f => f.endsWith(".sql")).sort(), missing = files.filter(f => !have.has(f));
    say(!missing.length, `database tables are up to date (${files.length - missing.length} of ${files.length} migrations applied)`, "run: npm run migrate");
    if (!missing.length) {
      const [[sa]] = await pool.query("SELECT COUNT(*) AS n, MAX(totp_enabled) AS tf FROM users WHERE super_flag = 1");
      say(sa.n === 1, "the Super Admin exists", "put SUPER_ADMIN_NAME/EMAIL/PASSWORD in .env and run: npm run create:super-admin (then delete the password line)");
      console.log("\n2. Before real customers");
      const [set] = await pool.query("SELECT setting_key AS k, setting_value AS v FROM settings"), s = Object.fromEntries(set.map(r => [r.k, r.v]));
      for (const k of ["business_name", "business_gstin", "business_address", "business_state"]) if (!s[k]) note(`${k} is empty`, "Admin > Orders > Settings (needed for invoices)");
      const [[cat]] = await pool.query("SELECT COUNT(*) AS n FROM categories"), [[prod]] = await pool.query("SELECT COUNT(*) AS n FROM products WHERE is_active = 1 AND is_demo = 0");
      if (!cat.n) note("no categories yet", "Admin > Manage > Categories"); if (!prod.n) note("no real products yet", "Admin > Manage > Add product");
      if (sa.n === 1 && !sa.tf) note("the Super Admin has no two-factor sign-in", "set TOTP_ENC_KEY, then dashboard > Two-factor sign-in");
      const [[demo]] = await pool.query("SELECT COUNT(*) AS n FROM products WHERE is_demo = 1"); if (demo.n) note(`${demo.n} demo products exist`, "run: npm run remove:demo (or start the live database without seed:demo)");
    }
  } catch (e) { say(false, "the database answers", `${e.message}. Check DB_* values, DB_SSL, and the provider's allowed addresses`); }
  if (pool) await pool.end();
  try { const { check } = require("../src/configcheck"), r = check({ ...process.env, NODE_ENV: "production" });   // what a production start would complain about
    r.errors.forEach(m => note("PROBLEM for production: " + m)); r.warnings.forEach(m => note(m)); } catch (e) { /* ignore */ }
  console.log(problems ? `\n${problems} thing(s) to fix before it will run.\n` : "\nReady to run: npm start\n");
  process.exit(problems ? 1 : 0);
})();
