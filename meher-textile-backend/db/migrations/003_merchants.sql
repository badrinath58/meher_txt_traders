-- 003: merchants, raw materials, incoming stock, merchant payments.
CREATE TABLE merchants (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, merchant_code VARCHAR(20) NOT NULL UNIQUE, name VARCHAR(100) NOT NULL, business_name VARCHAR(150),
  phone VARCHAR(20), email VARCHAR(150), address TEXT, gstin VARCHAR(15), bank_details TEXT, is_active TINYINT(1) NOT NULL DEFAULT 1, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
CREATE TABLE raw_materials (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, sku VARCHAR(40) NOT NULL UNIQUE, name VARCHAR(120) NOT NULL,
  category ENUM('fabric','button','zipper','thread','packaging','other') NOT NULL, merchant_id INT UNSIGNED NULL, purchase_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  quantity DECIMAL(12,3) NOT NULL DEFAULT 0, unit VARCHAR(15) NOT NULL, purchase_date DATE, storage_location VARCHAR(80), reorder_threshold DECIMAL(12,3) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CHECK (quantity >= 0), FOREIGN KEY (merchant_id) REFERENCES merchants(id));
CREATE TABLE merchant_purchases (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, merchant_id INT UNSIGNED NOT NULL, invoice_no VARCHAR(50) NOT NULL,
  purchase_date DATE NOT NULL, total_amount DECIMAL(12,2) NOT NULL, invoice_file_url VARCHAR(300), status ENUM('received','inspected','accepted') NOT NULL DEFAULT 'received',
  created_by INT UNSIGNED, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, UNIQUE KEY uq_invoice (merchant_id, invoice_no), FOREIGN KEY (merchant_id) REFERENCES merchants(id));
CREATE TABLE merchant_purchase_items (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, purchase_id INT UNSIGNED NOT NULL, raw_material_id INT UNSIGNED NULL, variant_id INT UNSIGNED NULL,
  qty_received DECIMAL(12,3) NOT NULL, qty_accepted DECIMAL(12,3) NOT NULL DEFAULT 0, qty_rejected DECIMAL(12,3) NOT NULL DEFAULT 0, unit_price DECIMAL(12,2) NOT NULL,
  CHECK (raw_material_id IS NOT NULL OR variant_id IS NOT NULL), FOREIGN KEY (purchase_id) REFERENCES merchant_purchases(id) ON DELETE CASCADE,
  FOREIGN KEY (raw_material_id) REFERENCES raw_materials(id), FOREIGN KEY (variant_id) REFERENCES product_variants(id));
CREATE TABLE merchant_payments (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, merchant_id INT UNSIGNED NOT NULL, purchase_id INT UNSIGNED NULL, amount DECIMAL(12,2) NOT NULL,
  paid_on DATE NOT NULL, method VARCHAR(30), txn_reference VARCHAR(80), created_by INT UNSIGNED, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (merchant_id) REFERENCES merchants(id), FOREIGN KEY (purchase_id) REFERENCES merchant_purchases(id));
