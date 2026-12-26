-- 008: remember the per-piece rate at the moment work is assigned, so a later rate change never rewrites old earnings.
ALTER TABLE tailor_assignments ADD COLUMN piece_rate DECIMAL(10,2) NULL AFTER qty_required;
INSERT IGNORE INTO settings (setting_key, setting_value) VALUES ('payroll_leave_paid', '0');  -- 0 = leave days are unpaid, 1 = paid
