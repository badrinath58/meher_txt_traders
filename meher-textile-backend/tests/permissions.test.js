// Run with: npm test   (uses Node's built-in test runner, no extra library)
const test = require("node:test"), assert = require("node:assert");
const { can, canManageStaff } = require("../src/authz");
const { emailOk, phoneOk, passwordProblem } = require("../src/validate");

test("super admin can do everything", () => assert.ok(can("super_admin", new Set(), "anything")));
test("manager only gets granted permissions", () => {
  const granted = new Set(["reports.view"]);
  assert.ok(can("manager", granted, "reports.view"));
  assert.ok(!can("manager", granted, "payroll.manage"));
});
test("unknown roles and customers are denied", () => { assert.ok(!can("customer", new Set(["x"]), "x")); assert.ok(!can(undefined, new Set(), "x")); });
test("nobody can change the super admin", () => {
  assert.ok(!canManageStaff("super_admin", { super_flag: 1, role: "super_admin" }));
  assert.ok(!canManageStaff("manager", { super_flag: null, role: "manager" }));   // managers cannot manage managers
  assert.ok(canManageStaff("super_admin", { super_flag: null, role: "manager" }));
});
test("input validation", () => {
  assert.ok(emailOk("a@b.co")); assert.ok(!emailOk("nope")); assert.ok(phoneOk("9876543210")); assert.ok(!phoneOk("1234567890"));
  assert.ok(passwordProblem("short1")); assert.ok(passwordProblem("onlyletters")); assert.equal(passwordProblem("abcdefg1"), null);
  assert.ok(passwordProblem("abcdefg1", 12));                                       // manager passwords need 12+
});
