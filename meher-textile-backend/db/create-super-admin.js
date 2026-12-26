// create-super-admin.js — one-time, secure creation of THE Super Admin.
// Reads details from environment variables (so the password is not in shell history), hashes it, and refuses to run twice.
const { pool } = require("../src/db");
const bcrypt = require("bcryptjs");

(async () => {
  const { SUPER_ADMIN_NAME: name, SUPER_ADMIN_EMAIL: email, SUPER_ADMIN_PASSWORD: pw } = process.env;
  if (!name || !email || !pw) throw new Error("Set SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD in .env first");
  if (pw.length < 12) throw new Error("Password must be at least 12 characters");
  const [[exists]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE super_flag = 1");
  if (exists.n > 0) throw new Error("A Super Admin already exists. Only one is allowed.");
  const [[role]] = await pool.query("SELECT id FROM roles WHERE name = 'super_admin'");
  // super_flag = 1 plus the UNIQUE constraint means the database itself blocks a second Super Admin.
  await pool.query("INSERT INTO users (role_id, name, email, password_hash, super_flag) VALUES (?,?,?,?,1)", [role.id, name, email, await bcrypt.hash(pw, 12)]);
  console.log("Super Admin created. Now remove SUPER_ADMIN_PASSWORD from .env."); await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
