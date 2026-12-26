-- 002: catalogue + finished-garment inventory. One inventory row per variant (colour + size).
CREATE TABLE categories (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, parent_id INT UNSIGNED NULL, name VARCHAR(80) NOT NULL, slug VARCHAR(100) NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0, is_active TINYINT(1) NOT NULL DEFAULT 1, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (parent_id) REFERENCES categories(id));
CREATE TABLE products (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, category_id INT UNSIGNED NOT NULL, sku VARCHAR(40) NOT NULL UNIQUE, slug VARCHAR(160) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL, description TEXT, brand VARCHAR(80), mrp DECIMAL(12,2) NOT NULL, selling_price DECIMAL(12,2) NOT NULL,
  gst_rate DECIMAL(5,2) NULL, -- configurable per product, never hardcoded in code
  is_demo TINYINT(1) NOT NULL DEFAULT 0, -- demo rows are easy to find and delete before going live
  is_active TINYINT(1) NOT NULL DEFAULT 1, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CHECK (selling_price <= mrp), FOREIGN KEY (category_id) REFERENCES categories(id), INDEX idx_prod_cat (category_id));
CREATE TABLE product_images (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, product_id INT UNSIGNED NOT NULL, color VARCHAR(40),
  view_type ENUM('front','back','side','fabric','other') NOT NULL, url VARCHAR(400) NOT NULL, sort_order INT NOT NULL DEFAULT 0,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE);
CREATE TABLE product_variants (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, product_id INT UNSIGNED NOT NULL, sku VARCHAR(60) NOT NULL UNIQUE,
  color VARCHAR(40) NOT NULL, color_hex CHAR(7), size VARCHAR(10) NOT NULL, price_override DECIMAL(12,2) NULL, is_active TINYINT(1) NOT NULL DEFAULT 1, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_variant (product_id, color, size), FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE);
CREATE TABLE inventory (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, variant_id INT UNSIGNED NOT NULL UNIQUE, quantity INT NOT NULL DEFAULT 0,
  reserved_qty INT NOT NULL DEFAULT 0, cost_price DECIMAL(12,2) NOT NULL DEFAULT 0, location VARCHAR(80), reorder_level INT NOT NULL DEFAULT 5, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- the database itself refuses negative stock (overselling protection, a second line of defence after transactions)
  CHECK (quantity >= 0), CHECK (reserved_qty >= 0), CHECK (reserved_qty <= quantity), FOREIGN KEY (variant_id) REFERENCES product_variants(id));
-- Reservation during checkout; a scheduled job releases rows past expires_at.
CREATE TABLE inventory_reservations (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, variant_id INT UNSIGNED NOT NULL, customer_id INT UNSIGNED NOT NULL,
  qty INT NOT NULL, status ENUM('active','converted','released','expired') NOT NULL DEFAULT 'active', expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_res_exp (status, expires_at),
  FOREIGN KEY (variant_id) REFERENCES product_variants(id), FOREIGN KEY (customer_id) REFERENCES customers(id));
-- Every stock change is logged here (history, damaged, returns, transfers).
CREATE TABLE inventory_transactions (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, variant_id INT UNSIGNED NOT NULL,
  type ENUM('purchase','sale','release','adjustment','transfer','damaged','return') NOT NULL, qty_change INT NOT NULL,
  ref_type VARCHAR(30), ref_id INT UNSIGNED, note VARCHAR(255), created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_it_variant (variant_id, created_at), FOREIGN KEY (variant_id) REFERENCES product_variants(id));
