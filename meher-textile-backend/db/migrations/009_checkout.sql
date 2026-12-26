-- 009: checkout support.
-- idempotency_key: clicking "Place order" twice (or a network retry) returns the SAME order instead of creating two.
-- confirmed_at: set once, when the order is truly confirmed (COD accepted or payment verified). Stock is deducted exactly then.
ALTER TABLE orders ADD COLUMN idempotency_key VARCHAR(64) NULL AFTER order_no, ADD COLUMN confirmed_at DATETIME NULL, ADD UNIQUE KEY uq_order_idem (idempotency_key);
ALTER TABLE inventory_reservations ADD COLUMN order_id INT UNSIGNED NULL, ADD INDEX idx_res_order (order_id), ADD FOREIGN KEY (order_id) REFERENCES orders(id);
-- Business settings (editable by the Super Admin; nothing here is hardcoded in the program).
INSERT IGNORE INTO settings (setting_key, setting_value) VALUES
 ('delivery_charge','79'), ('free_delivery_above','1999'), ('cod_enabled','0'), ('prices_include_tax','1'), ('reservation_minutes','15'),
 ('return_window_days','7'), ('business_name',''), ('business_gstin',''), ('business_address',''), ('business_state','');
