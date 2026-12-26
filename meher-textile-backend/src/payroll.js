// payroll.js — production and pay rules as plain functions (no database), so they can be tested and explained.
const { http } = require("./stockmath");
const r2 = n => Math.round(n * 100) / 100;

// Allowed production status moves (a task can only go forward through the workshop steps)
const NEXT = {
  pending_assignment: ["assigned"], assigned: ["cutting", "stitching"], cutting: ["stitching"], stitching: ["quality_inspection"],
  quality_inspection: ["completed", "rework_required"], rework_required: ["stitching"], completed: ["ready_for_dispatch"], ready_for_dispatch: []
};
const canMove = (from, to) => (NEXT[from] || []).includes(to);

// One daily record. Example from the brief: required 20, completed 12 (accepted 11, rejected 1) leaves pending 8.
function checkRecord({ required, alreadyCompleted, completed, accepted, rejected, rework }) {
  for (const n of [completed, accepted, rejected, rework]) if (!Number.isInteger(n) || n < 0) throw http(400, "Quantities must be whole numbers, 0 or more");
  if (completed < 1) throw http(400, "Completed quantity must be at least 1");
  if (accepted + rejected + rework > completed) throw http(400, "Accepted + rejected + rework cannot be more than completed");
  if (alreadyCompleted + completed > required) throw http(409, `Only ${required - alreadyCompleted} pieces are still pending`);
}
function summarize(required, records) {                          // records: [{completed, accepted, rejected, rework, approved}]
  const s = records.reduce((a, r) => ({ completed: a.completed + r.completed, accepted: a.accepted + r.accepted, rejected: a.rejected + r.rejected,
    rework: a.rework + r.rework, approved: a.approved + (r.approved || 0) }), { completed: 0, accepted: 0, rejected: 0, rework: 0, approved: 0 });
  return { assigned: required, ...s, pending: Math.max(required - s.completed, 0), payable: s.accepted + s.approved };
}
// Per-piece earnings: ONLY accepted pieces (plus pieces a manager approved) are paid. Rejected and rework pieces are not.
const pieceEarnings = rows => r2(rows.reduce((t, r) => t + (r.accepted + (r.approved || 0)) * Number(r.rate || 0), 0));
// Balance owed to a tailor. Advances count as already paid; deductions reduce what is owed. A negative balance = advance still to recover.
function tailorBalance({ earned, payments }) {
  const sum = kind => r2(payments.filter(p => p.kind === kind).reduce((t, p) => t + Number(p.amount), 0));
  const wages = sum("wage"), advances = sum("advance"), deductions = sum("deduction");
  return { earned: r2(earned), wages, advances, deductions, paid: r2(wages + advances), balance: r2(earned - deductions - wages - advances) };
}
// Fixed-salary employees: pay for days present (half days count 0.5; leave counts only if the business pays leave).
function grossSalary({ monthly, daysInMonth, present = 0, half = 0, leave = 0, leavePaid = false }) {
  const days = present + half * 0.5 + (leavePaid ? leave : 0);
  return r2(Number(monthly) * Math.min(days, daysInMonth) / daysInMonth);
}
function netSalary(gross, deductions, advances) {
  const net = r2(gross - deductions - advances);
  if (deductions < 0 || advances < 0) throw http(400, "Deductions and advances cannot be negative");
  if (net < 0) throw http(400, "Deductions and advances are more than the salary earned");
  return net;
}
module.exports = { NEXT, canMove, checkRecord, summarize, pieceEarnings, tailorBalance, grossSalary, netSalary };
