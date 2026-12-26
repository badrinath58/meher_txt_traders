-- 011: returns workflow details, refund records, notification channels/outbox, return policy settings.
ALTER TABLE returns ADD COLUMN admin_note VARCHAR(255) NULL, ADD COLUMN pickup_date DATE NULL, ADD COLUMN inspection_ok TINYINT(1) NULL,
  ADD COLUMN restocked TINYINT(1) NOT NULL DEFAULT 0, ADD COLUMN reviewed_by INT UNSIGNED NULL;
-- merchant_refund_id is OUR unique id sent to PhonePe, so a refund can never be sent twice by accident.
ALTER TABLE refunds ADD COLUMN order_id INT UNSIGNED NULL, ADD COLUMN merchant_refund_id VARCHAR(63) NULL, ADD COLUMN method ENUM('phonepe','manual','mock') NOT NULL DEFAULT 'manual',
  ADD COLUMN reference VARCHAR(80) NULL, ADD COLUMN reason VARCHAR(120) NULL, ADD COLUMN created_by INT UNSIGNED NULL, ADD UNIQUE KEY uq_refund_mid (merchant_refund_id);
-- Per-channel choices. Email and SMS default on for order messages; WhatsApp and browser push are opt-in.
ALTER TABLE customers ADD COLUMN pref_email TINYINT(1) NOT NULL DEFAULT 1, ADD COLUMN pref_sms TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN pref_whatsapp TINYINT(1) NOT NULL DEFAULT 0, ADD COLUMN pref_push TINYINT(1) NOT NULL DEFAULT 0;
-- Every outside message is written here first, then sent. status: simulated = the mock mode "sent" it, sent = a real provider accepted it.
CREATE TABLE notification_outbox (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, customer_id INT UNSIGNED NULL, channel ENUM('email','sms','whatsapp','push') NOT NULL,
  to_address VARCHAR(150) NOT NULL, subject VARCHAR(150), body TEXT NOT NULL, category VARCHAR(20) NOT NULL,
  status ENUM('pending','sent','simulated','failed') NOT NULL DEFAULT 'pending', attempts TINYINT NOT NULL DEFAULT 0, error VARCHAR(200),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, sent_at TIMESTAMP NULL, INDEX idx_outbox_status (status, id),
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL);
INSERT IGNORE INTO settings (setting_key, setting_value) VALUES
 ('mtm_return_allowed', '0'),
 ('policy_return', 'Unused items in original condition can be returned within the return window shown at checkout. Refunds go back to the original payment method after the item passes inspection.'),
 ('policy_mtm', 'Made-to-measure items are stitched for you from the measurements you give, so they cannot be returned for size or change of mind. If an item is defective or not stitched to your measurements, tell us and we will rework or replace it.');
