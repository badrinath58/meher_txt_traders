-- 004: orders, payments, returns, shipping, notifications, finance, audit.
CREATE TABLE coupons (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, code VARCHAR(30) NOT NULL UNIQUE, discount_type ENUM('percent','flat') NOT NULL, discount_value DECIMAL(10,2) NOT NULL,
  min_order DECIMAL(12,2) NOT NULL DEFAULT 0, max_uses INT NULL, used_count INT NOT NULL DEFAULT 0, starts_at DATETIME, ends_at DATETIME, is_active TINYINT(1) NOT NULL DEFAULT 1, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
CREATE TABLE orders (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, order_no VARCHAR(30) NOT NULL UNIQUE, customer_id INT UNSIGNED NOT NULL, address_snapshot JSON NOT NULL,
  subtotal DECIMAL(12,2) NOT NULL, discount DECIMAL(12,2) NOT NULL DEFAULT 0, delivery_charge DECIMAL(12,2) NOT NULL DEFAULT 0, tax DECIMAL(12,2) NOT NULL DEFAULT 0, total DECIMAL(12,2) NOT NULL,
  coupon_id INT UNSIGNED NULL, status ENUM('placed','payment_confirmed','processing','packing','dispatched','in_transit','out_for_delivery','delivered','cancelled') NOT NULL DEFAULT 'placed',
  payment_status ENUM('pending','paid','failed','refunded','partial_refund') NOT NULL DEFAULT 'pending', payment_method VARCHAR(30), created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_orders_cust (customer_id, created_at), FOREIGN KEY (customer_id) REFERENCES customers(id), FOREIGN KEY (coupon_id) REFERENCES coupons(id));
CREATE TABLE order_items (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, order_id INT UNSIGNED NOT NULL, variant_id INT UNSIGNED NOT NULL, product_name VARCHAR(150) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL, qty INT NOT NULL, tax DECIMAL(12,2) NOT NULL DEFAULT 0, is_made_to_measure TINYINT(1) NOT NULL DEFAULT 0, measurement_id INT UNSIGNED NULL,
  measurement_data JSON NULL, tailoring_notes TEXT, CHECK (qty > 0), FOREIGN KEY (order_id) REFERENCES orders(id), FOREIGN KEY (variant_id) REFERENCES product_variants(id),
  FOREIGN KEY (measurement_id) REFERENCES customer_measurements(id));
CREATE TABLE order_status_history (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, order_id INT UNSIGNED NOT NULL, status VARCHAR(30) NOT NULL, note VARCHAR(255), changed_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (order_id) REFERENCES orders(id));
CREATE TABLE carts (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, customer_id INT UNSIGNED NOT NULL UNIQUE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE);
CREATE TABLE cart_items (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, cart_id INT UNSIGNED NOT NULL, variant_id INT UNSIGNED NOT NULL, qty INT NOT NULL, is_made_to_measure TINYINT(1) NOT NULL DEFAULT 0,
  measurement_data JSON NULL, UNIQUE KEY uq_cart_variant (cart_id, variant_id, is_made_to_measure), CHECK (qty > 0),
  FOREIGN KEY (cart_id) REFERENCES carts(id) ON DELETE CASCADE, FOREIGN KEY (variant_id) REFERENCES product_variants(id));
CREATE TABLE wishlists (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, customer_id INT UNSIGNED NOT NULL, product_id INT UNSIGNED NOT NULL,
  notify_back_in_stock TINYINT(1) NOT NULL DEFAULT 0, notify_price_drop TINYINT(1) NOT NULL DEFAULT 0, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_wish (customer_id, product_id), FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE, FOREIGN KEY (product_id) REFERENCES products(id));
CREATE TABLE product_reviews (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, product_id INT UNSIGNED NOT NULL, customer_id INT UNSIGNED NOT NULL, order_item_id INT UNSIGNED NULL,
  rating TINYINT NOT NULL, body TEXT, is_approved TINYINT(1) NOT NULL DEFAULT 0, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK (rating BETWEEN 1 AND 5),
  UNIQUE KEY uq_review (product_id, customer_id), FOREIGN KEY (product_id) REFERENCES products(id), FOREIGN KEY (customer_id) REFERENCES customers(id), FOREIGN KEY (order_item_id) REFERENCES order_items(id));
-- Payments: idempotency_key + unique merchant_txn_id stop duplicate processing. Only server verification/webhooks may set status to success.
CREATE TABLE payments (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, order_id INT UNSIGNED NOT NULL, gateway VARCHAR(20) NOT NULL, merchant_txn_id VARCHAR(60) NOT NULL UNIQUE,
  gateway_txn_id VARCHAR(80), idempotency_key VARCHAR(80) NOT NULL UNIQUE, amount DECIMAL(12,2) NOT NULL, status ENUM('initiated','success','failed','refunded') NOT NULL DEFAULT 'initiated',
  is_mock TINYINT(1) NOT NULL DEFAULT 0, gateway_response JSON NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (order_id) REFERENCES orders(id));
CREATE TABLE returns (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, order_item_id INT UNSIGNED NOT NULL, customer_id INT UNSIGNED NOT NULL, kind ENUM('return','replacement','refund') NOT NULL, qty INT NOT NULL,
  reason VARCHAR(120) NOT NULL, description TEXT, photo_urls JSON NULL, status ENUM('submitted','under_review','approved','rejected','pickup_scheduled','received','inspected','completed') NOT NULL DEFAULT 'submitted',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (order_item_id) REFERENCES order_items(id), FOREIGN KEY (customer_id) REFERENCES customers(id));
CREATE TABLE refunds (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, payment_id INT UNSIGNED NOT NULL, return_id INT UNSIGNED NULL, amount DECIMAL(12,2) NOT NULL, gateway_refund_id VARCHAR(80),
  status ENUM('pending','processed','failed') NOT NULL DEFAULT 'pending', created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (payment_id) REFERENCES payments(id), FOREIGN KEY (return_id) REFERENCES returns(id));
CREATE TABLE shipments (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, order_id INT UNSIGNED NOT NULL, courier VARCHAR(40), tracking_no VARCHAR(60), status VARCHAR(30), is_manual TINYINT(1) NOT NULL DEFAULT 0,
  shipped_at DATETIME, delivered_at DATETIME, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (order_id) REFERENCES orders(id));
CREATE TABLE notifications (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, customer_id INT UNSIGNED NULL, user_id INT UNSIGNED NULL, channel ENUM('in_app','email','sms','whatsapp','push') NOT NULL DEFAULT 'in_app',
  title VARCHAR(150) NOT NULL, body TEXT, is_read TINYINT(1) NOT NULL DEFAULT 0, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE, FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE expenses (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, category VARCHAR(40) NOT NULL, description VARCHAR(200), amount DECIMAL(12,2) NOT NULL, spent_on DATE NOT NULL, created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);
-- Audit log never stores passwords or secrets in meta.
CREATE TABLE audit_logs (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, actor_type ENUM('user','customer','system') NOT NULL, actor_id INT UNSIGNED NULL, action VARCHAR(60) NOT NULL,
  entity VARCHAR(40), entity_id INT UNSIGNED, meta JSON NULL, ip VARCHAR(45), created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_audit (entity, entity_id), INDEX idx_audit_actor (actor_type, actor_id));
CREATE TABLE settings (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, setting_key VARCHAR(60) NOT NULL UNIQUE, setting_value TEXT, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
