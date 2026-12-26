// totp.js — authenticator-app codes (TOTP, RFC 6238) using only Node's built-in crypto. No extra library.
// The idea: the server and the phone share a secret. Every 30 seconds both compute a 6-digit number from the secret and the clock
// (HMAC-SHA1 of the time step), so a stolen password alone is not enough to sign in.
const crypto = require("crypto");
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";                      // base32: the format authenticator apps use for the shared key

function base32Encode(buf) { let bits = "", out = ""; for (const b of buf) bits += b.toString(2).padStart(8, "0"); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)]; return out; }
function base32Decode(s) {
  let bits = ""; for (const c of String(s).replace(/=+$/, "").replace(/\s/g, "").toUpperCase()) { const v = B32.indexOf(c); if (v < 0) throw new Error("Not base32"); bits += v.toString(2).padStart(5, "0"); }
  const bytes = []; for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(bytes);
}
// HOTP: a number from a secret and a counter. "Dynamic truncation" picks 4 bytes of the HMAC and keeps the last `digits` digits.
function hotp(key, counter, digits = 6) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", key).update(buf).digest(), off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}
const stepOf = (ms, period = 30) => Math.floor(ms / 1000 / period);           // TOTP = HOTP with counter = time / 30 seconds
// Returns the accepted time step, or null. window=1 allows one step either side (clock drift). A step at or before lastStep is refused: a code works only once.
function verifyTotp(base32, code, nowMs, window = 1, lastStep = null) {
  if (!/^\d{6}$/.test(String(code))) return null;
  const key = base32Decode(base32), cur = stepOf(nowMs);
  for (let s = cur - window; s <= cur + window; s++) {
    if (lastStep !== null && lastStep !== undefined && s <= Number(lastStep)) continue;
    if (crypto.timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(String(code)))) return s;       // constant-time compare
  }
  return null;
}
const newSecret = () => base32Encode(crypto.randomBytes(20));
const otpauthUrl = (secret, account, issuer = "Meher Textile Traders") => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;

// Encrypt the secret before it goes into the database (AES-256-GCM: encrypts AND detects tampering). The key lives only in the server's environment.
const keyOk = k => /^[0-9a-f]{64}$/i.test(k || "");
function encryptSecret(plain, keyHex) {
  if (!keyOk(keyHex)) throw new Error("TOTP_ENC_KEY must be 64 hex characters");
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), iv), enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}
function decryptSecret(blob, keyHex) {
  const [v, iv, tag, enc] = String(blob).split(":"); if (v !== "v1" || !keyOk(keyHex)) throw new Error("Cannot decrypt the secret");
  const d = crypto.createDecipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), Buffer.from(iv, "base64")); d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}
// One-time backup codes shown once at set-up (only their hashes are stored)
const newRecoveryCodes = (n = 8) => Array.from({ length: n }, () => { const h = crypto.randomBytes(5).toString("hex"); return h.slice(0, 5) + "-" + h.slice(5); });
module.exports = { base32Encode, base32Decode, hotp, stepOf, verifyTotp, newSecret, otpauthUrl, keyOk, encryptSecret, decryptSecret, newRecoveryCodes };
