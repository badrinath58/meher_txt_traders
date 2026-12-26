// authz.js — the permission rules as plain functions (no database), so they can be tested.
// Super admin: everything. Manager: only the permission codes granted to the manager role.
function can(role, granted, code) {
  if (role === "super_admin") return true;
  if (role === "manager") return granted.has(code);
  return false;                                  // unknown role: deny by default
}
// Who may change a staff account? Only the super admin, and never the super admin account itself.
function canManageStaff(actorRole, target) {
  if (target.super_flag) return false;           // nobody can modify/deactivate the Super Admin
  return actorRole === "super_admin" && target.role === "manager";
}
module.exports = { can, canManageStaff };
