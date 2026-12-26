-- 005: employees, tailors, production and payroll. Tailor piece-pay is kept apart from fixed salaries.
CREATE TABLE employees (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, employee_code VARCHAR(20) NOT NULL UNIQUE, name VARCHAR(100) NOT NULL, phone VARCHAR(20), job_role VARCHAR(60),
  joining_date DATE, monthly_salary DECIMAL(12,2) NOT NULL DEFAULT 0, is_active TINYINT(1) NOT NULL DEFAULT 1, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
CREATE TABLE tailors (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, tailor_code VARCHAR(20) NOT NULL UNIQUE, name VARCHAR(100) NOT NULL, phone VARCHAR(20), address TEXT, joining_date DATE,
  payment_type ENUM('per_piece','monthly') NOT NULL, per_piece_rate DECIMAL(10,2) NULL, monthly_salary DECIMAL(12,2) NULL, is_active TINYINT(1) NOT NULL DEFAULT 1, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP);
CREATE TABLE tailor_assignments (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, production_code VARCHAR(30) NOT NULL UNIQUE, order_item_id INT UNSIGNED NULL, tailor_id INT UNSIGNED NULL,
  garment_type VARCHAR(40) NOT NULL, product_details VARCHAR(200), qty_required INT NOT NULL, measurements JSON NULL, fabric_notes VARCHAR(200), assigned_on DATE, due_on DATE,
  status ENUM('pending_assignment','assigned','cutting','stitching','quality_inspection','rework_required','completed','ready_for_dispatch') NOT NULL DEFAULT 'pending_assignment',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CHECK (qty_required > 0), FOREIGN KEY (order_item_id) REFERENCES order_items(id), FOREIGN KEY (tailor_id) REFERENCES tailors(id));
-- Daily record: accepted pieces are the payable ones (rejected/rework are not paid unless a manager approves them).
CREATE TABLE production_records (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, assignment_id INT UNSIGNED NOT NULL, record_date DATE NOT NULL, completed_qty INT NOT NULL DEFAULT 0,
  accepted_qty INT NOT NULL DEFAULT 0, rejected_qty INT NOT NULL DEFAULT 0, rework_qty INT NOT NULL DEFAULT 0, approved_payable_qty INT NOT NULL DEFAULT 0, approved_by INT UNSIGNED NULL,
  created_by INT UNSIGNED, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK (accepted_qty + rejected_qty + rework_qty <= completed_qty),
  FOREIGN KEY (assignment_id) REFERENCES tailor_assignments(id));
CREATE TABLE tailor_payments (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, tailor_id INT UNSIGNED NOT NULL, kind ENUM('wage','advance','deduction') NOT NULL DEFAULT 'wage', period_month CHAR(7),
  amount DECIMAL(12,2) NOT NULL, paid_on DATE, method VARCHAR(30), status ENUM('pending','partial','paid') NOT NULL DEFAULT 'pending', receipt_no VARCHAR(40), created_by INT UNSIGNED,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (tailor_id) REFERENCES tailors(id));
CREATE TABLE attendance (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, employee_id INT UNSIGNED NOT NULL, att_date DATE NOT NULL, status ENUM('present','absent','half_day','leave') NOT NULL,
  UNIQUE KEY uq_att (employee_id, att_date), FOREIGN KEY (employee_id) REFERENCES employees(id));
CREATE TABLE salaries (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, employee_id INT UNSIGNED NOT NULL, period_month CHAR(7) NOT NULL, gross DECIMAL(12,2) NOT NULL, deductions DECIMAL(12,2) NOT NULL DEFAULT 0,
  advances DECIMAL(12,2) NOT NULL DEFAULT 0, net DECIMAL(12,2) NOT NULL, status ENUM('pending','partial','paid') NOT NULL DEFAULT 'pending', UNIQUE KEY uq_sal (employee_id, period_month),
  FOREIGN KEY (employee_id) REFERENCES employees(id));
CREATE TABLE salary_payments (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, salary_id INT UNSIGNED NOT NULL, amount DECIMAL(12,2) NOT NULL, paid_on DATE NOT NULL, method VARCHAR(30), created_by INT UNSIGNED,
  FOREIGN KEY (salary_id) REFERENCES salaries(id));
