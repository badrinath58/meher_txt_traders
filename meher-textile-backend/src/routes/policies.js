// routes/policies.js — PUBLIC store policies and return rules (text and numbers the Super Admin edits in Settings).
const express = require("express");
const { pool } = require("../db");
const { wrap } = require("../auth");
const router = express.Router();
router.get("/", wrap(async (req, res) => {
  const [rows] = await pool.query("SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key IN ('policy_return','policy_mtm','return_window_days','mtm_return_allowed','business_name','business_address')");
  const s = Object.fromEntries(rows.map(r => [r.k, r.v]));
  res.json({ returnPolicy: s.policy_return || "", mtmPolicy: s.policy_mtm || "", returnWindowDays: Number(s.return_window_days || 0), mtmReturnsAllowed: s.mtm_return_allowed === "1", business: { name: s.business_name || "", address: s.business_address || "" } });
}));
module.exports = router;
