// migrate.js — runs every .sql file in db/migrations once, in name order.
// schema_migrations remembers which files already ran, so it is safe to run again.
require("dotenv").config();
const fs = require("fs"), path = require("path"), mysql = require("mysql2/promise");

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: true } : undefined,
    multipleStatements: true // a migration file contains many statements
  });
  await conn.query("CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(100) PRIMARY KEY, ran_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
  const [done] = await conn.query("SELECT name FROM schema_migrations");
  const ran = new Set(done.map(r => r.name));
  const dir = path.join(__dirname, "migrations");
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
    if (ran.has(file)) { console.log("skip", file); continue; }
    await conn.query(fs.readFileSync(path.join(dir, file), "utf8"));
    await conn.query("INSERT INTO schema_migrations (name) VALUES (?)", [file]);
    console.log("applied", file);
  }
  await conn.end();
})().catch(e => { console.error("Migration failed:", e.message); process.exit(1); });
