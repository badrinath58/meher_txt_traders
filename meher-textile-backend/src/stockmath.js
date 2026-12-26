// stockmath.js — the stock rules as plain functions (no database), so they can be unit-tested.
function http(status, message) { const e = new Error(message); e.status = status; return e; } // errors with an HTTP status
// New quantity after a change. Refuses non-whole numbers and anything that would oversell or dip into reserved stock.
function applyChange(quantity, reserved, change) {
  if (!Number.isInteger(change) || change === 0) throw http(400, "Change must be a whole number other than 0");
  const next = quantity + change;
  if (next < 0) throw http(409, "Not enough stock for this change");
  if (next < reserved) throw http(409, "Cannot go below stock reserved for customers");
  return next;
}
// Sign rules per movement type: damaged stock only goes down, returned stock only goes up.
function checkMovement(type, change) {
  if (!["adjustment", "damaged", "return"].includes(type)) throw http(400, "Unknown movement type");
  if (type === "damaged" && change > 0) throw http(400, "Damaged stock must be a negative number");
  if (type === "return" && change < 0) throw http(400, "Returned stock must be a positive number");
}
module.exports = { http, applyChange, checkMovement };
