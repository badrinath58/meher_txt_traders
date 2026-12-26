-- 014: scheduled sales. While a campaign is running, matching products show (and sell at) a lower price. The base price in `products` never changes.
-- Start and end times are the SHOP's local time (REPORT_TZ). category_id empty = the whole shop; a parent category covers its sub-categories.
CREATE TABLE campaigns (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, name VARCHAR(80) NOT NULL, discount_percent DECIMAL(5,2) NOT NULL, category_id INT UNSIGNED NULL,
  starts_at DATETIME NOT NULL, ends_at DATETIME NOT NULL, is_active TINYINT(1) NOT NULL DEFAULT 1, created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK (discount_percent > 0 AND discount_percent <= 90), CHECK (ends_at > starts_at),
  INDEX idx_campaign_run (is_active, starts_at, ends_at), FOREIGN KEY (category_id) REFERENCES categories(id));
