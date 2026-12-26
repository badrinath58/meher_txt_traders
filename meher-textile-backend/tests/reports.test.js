const test = require("node:test"), assert = require("node:assert");
const U = require("../src/reportutil");

test("period ranges", () => {
  assert.deepEqual(U.periodRange("daily", "2026-12-02"), { from: "2026-12-02", to: "2026-12-02" });
  assert.deepEqual(U.periodRange("weekly", "2026-12-02"), { from: "2026-11-30", to: "2026-12-06" });      // Wednesday -> Monday..Sunday
  assert.deepEqual(U.periodRange("monthly", "2026-02-10"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(U.periodRange("yearly", "2026-12-02"), { from: "2026-01-01", to: "2026-12-31" });
});
test("group choice can only pick a fixed SQL piece", () => {
  assert.equal(U.groupExpr("month", "x"), "DATE_FORMAT(x, '%Y-%m')");
  assert.equal(U.groupExpr("'; DROP TABLE orders; --", "x"), "DATE(x)");                                  // anything unknown falls back to day
});
test("time zone helper", () => { assert.equal(U.tzMinutes("+05:30"), 330); assert.equal(U.tzMinutes("-08:00"), -480); assert.equal(U.tzMinutes("junk"), 330); });
test("CSV neutralises spreadsheet formulas and quotes properly", () => {
  const csv = U.toCsv([{ name: "=HYPERLINK(\"x\")", note: "a,b", n: -5, q: 'say "hi"' }]);
  assert.ok(csv.includes("'=HYPERLINK")); assert.ok(csv.includes('"a,b"')); assert.ok(csv.includes(",-5,")); assert.ok(csv.includes('"say ""hi"""'));   // real numbers stay numbers
  assert.equal(U.toCsv([]), "\uFEFF\r\n");
});
test("merging sales and refunds by period", () => {
  const rows = U.mergeSeries([{ period: "2026-12-01", orders: 2, gross: 1000, discount: 0, delivery: 0, gst: 50 }], [{ period: "2026-12-01", refunds: 200 }, { period: "2026-12-02", refunds: 50 }]);
  assert.equal(rows[0].net, 800); assert.equal(rows[1].period, "2026-12-02"); assert.equal(rows[1].net, -50);
});
test("finance summary adds up", () => {
  const s = U.summarizeFinance({ moneyIn: 10000, refunds: 1000, merchantPaid: 3000, tailorPaid: 1500, salaryPaid: 2000, expenses: { rent: 1000, courier: 250.5 }, discounts: 300, gst: 480, receivables: 700, payables: { merchants: 500, salaries: 200, tailors: 100 } });
  assert.equal(s.netReceipts, 9000); assert.equal(s.expensesTotal, 1250.5); assert.equal(s.moneyOut, 7750.5); assert.equal(s.netCash, 1249.5); assert.equal(s.payablesTotal, 800);
});
