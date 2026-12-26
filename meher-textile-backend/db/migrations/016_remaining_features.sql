-- 016: the last features from the brief: gift vouchers, referrals, browser push, switchable services.
-- A gift voucher is a row in `coupons` with kind='voucher' and a balance that goes down as it is used. A coupon with customer_id set belongs to ONE customer (referral rewards).
ALTER TABLE coupons ADD COLUMN kind ENUM('coupon','voucher') NOT NULL DEFAULT 'coupon', ADD COLUMN balance DECIMAL(12,2) NULL, ADD COLUMN customer_id INT UNSIGNED NULL, ADD INDEX idx_coupon_customer (customer_id);
-- coupon_released: a cancelled order gives a gift voucher's balance back exactly ONCE
ALTER TABLE orders ADD COLUMN coupon_released TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN referral_code VARCHAR(12) NULL, ADD COLUMN referred_by INT UNSIGNED NULL, ADD UNIQUE KEY uq_referral_code (referral_code), ADD INDEX idx_referred_by (referred_by);
-- One reward per referred customer (unique referee_id), paid when their FIRST order is delivered.
CREATE TABLE referral_rewards (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, referrer_id INT UNSIGNED NOT NULL, referee_id INT UNSIGNED NOT NULL UNIQUE, order_id INT UNSIGNED NOT NULL,
  referrer_coupon_id INT UNSIGNED NULL, referee_coupon_id INT UNSIGNED NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (referrer_id) REFERENCES customers(id), FOREIGN KEY (referee_id) REFERENCES customers(id), FOREIGN KEY (order_id) REFERENCES orders(id));
-- Browser push: one row per browser the customer allowed notifications in (endpoint_hash lets the long endpoint be unique)
CREATE TABLE push_subscriptions (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, customer_id INT UNSIGNED NOT NULL, endpoint TEXT NOT NULL, endpoint_hash CHAR(64) NOT NULL UNIQUE,
  p256dh VARCHAR(200) NOT NULL, auth VARCHAR(100) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE);
INSERT IGNORE INTO settings (setting_key, setting_value) VALUES
 ('referral_enabled','0'), ('referral_reward_referrer','100'), ('referral_reward_referee','100'), ('gift_vouchers_enabled','0'),
 ('online_payments_enabled','1'), ('shipping_provider',''), ('gateway_fee_percent','0');
