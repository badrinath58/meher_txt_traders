// db.js — one shared connection POOL (reuses connections; works well on serverless too).
// Credentials come from environment variables, never from code.
require("dotenv").config();
const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: true } : undefined,
  waitForConnections: true, connectionLimit: 5, // small limit: serverless functions each open a pool
  decimalNumbers: true,                          // return DECIMAL money columns as numbers
  timezone: "Z"                                  // store and read all timestamps in UTC
});

// Run several queries as ONE all-or-nothing unit. If anything throws, everything is rolled back.
// Used later for stock, orders, payments and production updates.
async function withTransaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}
module.exports = { pool, withTransaction };
