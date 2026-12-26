-- 006: permission codes. Super Admin passes every check in code; Manager gets only the codes linked below.
-- NOT in this list on purpose (Super Admin only): managers.manage, audit.view, system configuration.
INSERT INTO permissions (code, description) VALUES
 ('reports.view','View dashboard and business reports'), ('customers.manage','Customer and order management'),
 ('merchants.manage','Merchants and incoming stock'), ('stock.manage','Raw material and finished stock'),
 ('tailors.manage','Tailors and production tracking'), ('employees.view','Employee details'),
 ('payroll.manage','Salary, wage and payment records');
INSERT INTO role_permissions (role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p WHERE r.name = 'manager';
