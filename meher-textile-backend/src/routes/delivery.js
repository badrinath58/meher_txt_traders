// routes/delivery.js — PUBLIC delivery check by PIN code (used on the product page). Uses the active courier, or says it is unavailable.
const express = require("express");
const { wrap } = require("../auth");
const { http } = require("../stockmath");
const { getSettings } = require("../orderflow");
const { pool } = require("../db");
const shipping = require("../shipping");
const { isPin } = require("../shipping/common");
const router = express.Router();
router.get("/check", wrap(async (req, res) => {
  const pin = String(req.query.pincode || ""); if (!isPin(pin)) throw http(400, "Enter a valid 6-digit PIN code");
  const courier = shipping.active();
  if (!courier) return res.json({ serviceable: null, message: "Delivery check is not available yet" });
  const r = await courier.checkPin(pin, { cod: req.query.cod === "1", settings: (await getSettings(pool)).raw });
  res.json({ serviceable: r.serviceable, etaDays: r.etaDays, mock: !!courier.mock });
}));
module.exports = router;
