// audit.js — records important actions. Never put passwords, tokens or OTPs in meta.
const { pool } = require("./db");
async function logAudit(req, action, entity, entityId, meta) {
  try {
    const actor = req.staff ? ["user", req.staff.id] : req.customer ? ["customer", req.customer.id] : ["system", null];
    await pool.query("INSERT INTO audit_logs (actor_type, actor_id, action, entity, entity_id, meta, ip) VALUES (?,?,?,?,?,?,?)",
      [actor[0], actor[1], action, entity || null, entityId || null, meta ? JSON.stringify(meta) : null, req.ip]);
  } catch (e) { console.error("audit failed:", e.message); } // a logging problem must never break the real action
}
module.exports = { logAudit };
