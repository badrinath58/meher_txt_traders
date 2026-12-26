-- 007: what the admin panel controls on the homepage (no code changes needed to update them).
-- product_tags decide which homepage section a product appears in.
CREATE TABLE product_tags (product_id INT UNSIGNED NOT NULL, tag ENUM('new','offer','trend','best','featured') NOT NULL,
  PRIMARY KEY (product_id, tag), FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE);
-- banners can be scheduled: they only show between starts_at and ends_at (empty = no limit).
CREATE TABLE banners (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, title VARCHAR(120) NOT NULL, subtitle VARCHAR(200), image_url VARCHAR(400), link_url VARCHAR(300),
  starts_at DATETIME NULL, ends_at DATETIME NULL, sort_order INT NOT NULL DEFAULT 0, is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
