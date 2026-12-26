// reportutil.js — report and finance helpers as plain functions (no database), so they can be tested and explained.
const r2 = n => Math.round(n * 100) / 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Business time zone, e.g. "+05:30" -> 330 minutes. Reports group by the shop's calendar day, not the server's.
function tzMinutes(s) {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(String(s || "")); if (!m) return 330;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}
// SQL piece that shifts a timestamp column from the database session's zone to the shop's zone. `col` is always OUR code, never user input.
const localTs = (col, minutes) => `DATE_ADD(${col}, INTERVAL (${Number(minutes)} - TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW())) MINUTE)`;

// Whitelist: the group choice picks one of these fixed SQL pieces; user text is never put into SQL.
const GROUPS = { day: c => `DATE(${c})`, week: c => `DATE_FORMAT(${c}, '%x-W%v')`, month: c => `DATE_FORMAT(${c}, '%Y-%m')`, year: c => `YEAR(${c})` };
const groupExpr = (group, col) => (GROUPS[group] || GROUPS.day)(col);

const iso = d => d.toISOString().slice(0, 10);
const parse = s => new Date(s + "T00:00:00Z");
// daily / weekly (Monday to Sunday) / monthly / yearly range that contains a date
function periodRange(kind, dateStr) {
  const d = parse(dateStr), y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (kind === "weekly") { const back = (d.getUTCDay() + 6) % 7, from = new Date(d.getTime() - back * 864e5); return { from: iso(from), to: iso(new Date(from.getTime() + 6 * 864e5)) }; }
  if (kind === "monthly") return { from: iso(new Date(Date.UTC(y, m, 1))), to: iso(new Date(Date.UTC(y, m + 1, 0))) };
  if (kind === "yearly") return { from: `${y}-01-01`, to: `${y}-12-31` };
  return { from: dateStr, to: dateStr };
}
// CSV export. Cells starting with = + - @ would run as FORMULAS when opened in Excel, so they get a leading apostrophe (CSV injection protection).
function toCsv(rows, columns) {
  const cols = columns || (rows[0] ? Object.keys(rows[0]) : []);
  const cell = v => {
    let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + [cols.join(","), ...rows.map(r => cols.map(c => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
// Join two period series (e.g. sales and refunds by day); periods missing on one side count as 0. net = gross - refunds.
function mergeSeries(sales, refunds) {
  const map = new Map(sales.map(r => [String(r.period), { ...r, period: String(r.period), refunds: 0 }]));
  for (const f of refunds) { const k = String(f.period); const row = map.get(k) || { period: k, orders: 0, gross: 0, discount: 0, delivery: 0, gst: 0, refunds: 0 }; row.refunds = Number(f.refunds); map.set(k, row); }
  return [...map.values()].map(r => ({ ...r, net: r2(Number(r.gross) - Number(r.refunds)) })).sort((a, b) => a.period.localeCompare(b.period));
}
// Management summary of MONEY MOVEMENT in a period (cash basis) plus what is still owed. Not a substitute for an accountant.
function summarizeFinance(x) {
  const expensesTotal = r2(Object.values(x.expenses).reduce((s, v) => s + Number(v), 0));
  const moneyOut = r2(x.merchantPaid + x.tailorPaid + x.salaryPaid + expensesTotal);
  const netReceipts = r2(x.moneyIn - x.refunds), payablesTotal = r2(x.payables.merchants + x.payables.salaries + x.payables.tailors);
  return { moneyIn: r2(x.moneyIn), refunds: r2(x.refunds), netReceipts, merchantPaid: r2(x.merchantPaid), tailorPaid: r2(x.tailorPaid), salaryPaid: r2(x.salaryPaid), expenses: x.expenses, expensesTotal,
    moneyOut, netCash: r2(netReceipts - moneyOut), discounts: r2(x.discounts), gst: r2(x.gst), receivables: r2(x.receivables), payables: x.payables, payablesTotal };
}
const EXPENSE_CATEGORIES = ["rent", "utilities", "packaging", "courier", "gateway_fee", "marketing", "maintenance", "transport", "other"];
module.exports = { DATE_RE, tzMinutes, localTs, groupExpr, periodRange, toCsv, mergeSeries, summarizeFinance, EXPENSE_CATEGORIES };
