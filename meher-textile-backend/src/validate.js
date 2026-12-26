// validate.js — small pure input checks (no database). Easy to unit-test and explain.
const emailOk = e => typeof e === "string" && e.length <= 150 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const phoneOk = p => typeof p === "string" && /^[6-9][0-9]{9}$/.test(p);          // 10-digit Indian mobile number
const passwordProblem = (pw, min = 8) => {                                          // returns a message, or null if fine
  if (typeof pw !== "string" || pw.length < min) return `Password must be at least ${min} characters`;
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "Password must contain letters and numbers";
  return null;
};
const MAX_OTP_ATTEMPTS = 5;
module.exports = { emailOk, phoneOk, passwordProblem, MAX_OTP_ATTEMPTS };
// --- Phase 4 additions ---
const skuOk = s => typeof s === "string" && /^[A-Za-z0-9-]{3,40}$/.test(s);
const hexOk = h => typeof h === "string" && /^#[0-9a-fA-F]{6}$/.test(h);
const moneyOk = n => typeof n === "number" && isFinite(n) && n >= 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6; // max 2 decimals
const httpsUrlOk = u => typeof u === "string" && u.length <= 400 && /^https:\/\/[^\s]+$/.test(u);
Object.assign(module.exports, { skuOk, hexOk, moneyOk, httpsUrlOk });
