-- 017: digital products (gift vouchers sold in the shop). A digital product has no delivery; buying one issues a gift voucher code.
ALTER TABLE products ADD COLUMN is_digital TINYINT(1) NOT NULL DEFAULT 0;
