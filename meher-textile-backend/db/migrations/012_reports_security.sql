-- 012: faster reports + account lockout counters.
ALTER TABLE orders ADD INDEX idx_orders_created (created_at);
ALTER TABLE payments ADD INDEX idx_payments_created (created_at);
ALTER TABLE audit_logs ADD INDEX idx_audit_created (created_at);
ALTER TABLE inventory_transactions ADD INDEX idx_invtx_created (created_at);
-- After 5 wrong passwords an account is locked for 15 minutes (on top of the per-address rate limit).
ALTER TABLE users ADD COLUMN failed_logins TINYINT NOT NULL DEFAULT 0, ADD COLUMN locked_until DATETIME NULL;
ALTER TABLE customers ADD COLUMN failed_logins TINYINT NOT NULL DEFAULT 0, ADD COLUMN locked_until DATETIME NULL;
