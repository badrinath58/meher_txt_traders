const test = require("node:test"), assert = require("node:assert");
const P = require("../src/payroll");

test("brief example: 20 assigned, 12 completed (11 accepted, 1 rejected) -> 8 pending", () => {
  const s = P.summarize(20, [{ completed: 12, accepted: 11, rejected: 1, rework: 0 }]);
  assert.deepEqual([s.assigned, s.completed, s.pending, s.accepted, s.rejected], [20, 12, 8, 11, 1]);
});
test("a record cannot complete more than is pending", () => {
  assert.throws(() => P.checkRecord({ required: 20, alreadyCompleted: 15, completed: 6, accepted: 6, rejected: 0, rework: 0 }), /still pending/);
  assert.throws(() => P.checkRecord({ required: 20, alreadyCompleted: 0, completed: 5, accepted: 4, rejected: 2, rework: 0 }), /cannot be more/);
});
test("rejected and rework pieces are not paid unless approved", () => {
  const rows = [{ accepted: 11, approved: 0, rate: 100 }];
  assert.equal(P.pieceEarnings(rows), 1100);
  assert.equal(P.pieceEarnings([{ accepted: 11, approved: 1, rate: 100 }]), 1200);
});
test("tailor balance with advance and deduction", () => {
  const b = P.tailorBalance({ earned: 1100, payments: [{ kind: "advance", amount: 200 }, { kind: "wage", amount: 500 }, { kind: "deduction", amount: 50 }] });
  assert.equal(b.balance, 350); assert.equal(b.paid, 700);
});
test("production steps only go forward", () => {
  assert.ok(P.canMove("assigned", "stitching")); assert.ok(!P.canMove("stitching", "completed")); assert.ok(P.canMove("quality_inspection", "rework_required")); assert.ok(!P.canMove("completed", "assigned"));
});
test("salary: days present, half days, leave policy", () => {
  assert.equal(P.grossSalary({ monthly: 30000, daysInMonth: 30, present: 24, half: 2, leave: 2, leavePaid: false }), 25000);
  assert.equal(P.grossSalary({ monthly: 30000, daysInMonth: 30, present: 24, half: 2, leave: 2, leavePaid: true }), 27000);
});
test("net salary cannot be negative", () => { assert.equal(P.netSalary(25000, 500, 2000), 22500); assert.throws(() => P.netSalary(1000, 800, 500)); });
