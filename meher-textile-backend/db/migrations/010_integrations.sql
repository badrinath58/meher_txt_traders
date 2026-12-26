-- 010: courier integration columns + shipping settings (all editable by the Super Admin, nothing hardcoded).
ALTER TABLE shipments ADD COLUMN provider VARCHAR(20) NULL, ADD COLUMN last_event VARCHAR(200) NULL, ADD INDEX idx_ship_awb (tracking_no);
INSERT IGNORE INTO settings (setting_key, setting_value) VALUES
 ('pickup_pincode',''), ('pickup_location_name',''), ('default_weight_kg','0.5'), ('default_length_cm','30'), ('default_breadth_cm','25'), ('default_height_cm','5');
