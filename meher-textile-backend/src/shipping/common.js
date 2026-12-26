// shipping/common.js — provider-independent helpers (no network, unit-tested).
// Every courier words its statuses differently; we translate them to a small set of our own.
const isPin = p => typeof p === "string" && /^[1-9][0-9]{5}$/.test(p);
function normalizeStatus(text) {
  const t = String(text || "").toLowerCase();
  if (/out for delivery/.test(t)) return "out_for_delivery";
  if (/\brto\b|return to origin|returned/.test(t)) return "rto";                // heading back to us
  if (/undelivered|ndr|attempt/.test(t)) return "ndr";                          // delivery failed, needs action
  if (/\bdelivered\b/.test(t)) return "delivered";
  if (/transit|picked|dispatch|shipped|reached|arrived|manifest|pickup done/.test(t)) return "in_transit";
  if (/booked|awb|created|scheduled|pending|new/.test(t)) return "booked";
  return "unknown";
}
// Only these courier states move the ORDER status (and only forward, via canAdvance).
const ORDER_STATUS_FOR = { in_transit: "in_transit", out_for_delivery: "out_for_delivery", delivered: "delivered" };
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
module.exports = { isPin, normalizeStatus, ORDER_STATUS_FOR, num };
