const test = require("node:test"), assert = require("node:assert");
const T = require("../src/totp");
const SECRET_ASCII = Buffer.from("12345678901234567890");                  // the test secret from RFC 6238

test("matches the official RFC 6238 test values (SHA-1, 8 digits)", () => {
  for (const [time, expected] of [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]])
    assert.equal(T.hotp(SECRET_ASCII, T.stepOf(time * 1000), 8), expected, `time ${time}`);
});
test("6-digit codes are the last 6 digits of those values", () => { assert.equal(T.hotp(SECRET_ASCII, 1, 6), "287082"); });
test("base32 round trip (what authenticator apps use)", () => {
  assert.equal(T.base32Encode(SECRET_ASCII), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"); assert.deepEqual(T.base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"), SECRET_ASCII);
  const s = T.newSecret(); assert.equal(s.length, 32); assert.deepEqual(T.base32Decode(s), T.base32Decode(s)); assert.throws(() => T.base32Decode("not base32!"));
});
test("a correct code is accepted once; replaying it is refused", () => {
  const secret = T.base32Encode(SECRET_ASCII), now = 59 * 1000;
  const step = T.verifyTotp(secret, "287082", now); assert.equal(step, 1);
  assert.equal(T.verifyTotp(secret, "287082", now, 1, step), null);                 // same step again: refused
});
test("clock drift of one step is allowed, two steps is not", () => {
  const secret = T.base32Encode(SECRET_ASCII);
  assert.equal(T.verifyTotp(secret, "287082", 59 * 1000 + 30000), 1);              // phone one step behind
  assert.equal(T.verifyTotp(secret, "287082", 59 * 1000 + 90000), null);
});
test("wrong or badly formed codes are refused", () => {
  const secret = T.base32Encode(SECRET_ASCII);
  for (const c of ["000000", "28708", "2870822", "abcdef", "", undefined]) assert.equal(T.verifyTotp(secret, c, 59 * 1000), null);
});
test("secrets are encrypted at rest and tampering is detected", () => {
  const key = "ab".repeat(32), blob = T.encryptSecret("JBSWY3DPEHPK3PXP", key);
  assert.ok(!blob.includes("JBSWY3DP")); assert.equal(T.decryptSecret(blob, key), "JBSWY3DPEHPK3PXP");
  assert.notEqual(T.encryptSecret("JBSWY3DPEHPK3PXP", key), blob);                    // fresh random IV each time
  assert.throws(() => T.decryptSecret(blob, "cd".repeat(32))); assert.throws(() => T.decryptSecret(blob.slice(0, -4) + "AAAA", key)); assert.throws(() => T.encryptSecret("x", "short"));
});
test("recovery codes look right and are different each time", () => {
  const a = T.newRecoveryCodes(), b = T.newRecoveryCodes(); assert.equal(a.length, 8); assert.ok(a.every(c => /^[0-9a-f]{5}-[0-9a-f]{5}$/.test(c))); assert.notDeepEqual(a, b);
});
