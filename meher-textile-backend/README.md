# Meher Textile Backend (Phase 2)

## Setup (local, beginner steps)
1. Create a free managed MySQL database (any provider) and note host, user, password, database name.
2. `npm install`
3. Copy `.env.example` to `.env` and fill it in.
4. `npm run migrate`        — creates all tables (safe to re-run)
5. `npm run seed:demo`      — optional demo products (marked is_demo)
6. Fill SUPER_ADMIN_* in `.env`, run `npm run create:super-admin`, then delete the password line.
7. `npm start`, then open http://localhost:4000/api/health and /api/products/1

## Folder map
- `db/migrations` plain SQL, one file per area (accounts, catalogue, merchants, sales, people/production)
- `db/*.js` migrate, demo seed, super-admin creation
- `src/db.js` connection pool + `withTransaction` helper
- `src/routes` API routes (products now; more each phase)

## Managers
Created by the Super Admin from the dashboard in Phase 3 (insert into `users` with role manager + a row in `managers`).

## Phase 3 additions (auth + dashboards)
1. `.env`: add STAFF_JWT_SECRET and CUSTOMER_JWT_SECRET (32+ random characters each, see `.env.example`).
2. `npm install` (new packages: jsonwebtoken, cookie-parser), then `npm run migrate` (applies 006 permissions).
3. `npm test` runs the permission and validation tests (no database needed).
4. Website: in `js/config.js` set `apiBase` to your API address (or "" if /api is on the same domain). Open `admin/index.html` for staff, `account.html` for customers.
5. Demo OTP: while NOTIFY_MODE=mock nothing is sent and every code is 123456. Live SMS/email is not built; it errors instead of pretending.

## Security notes (for viva)
- Passwords: bcrypt. OTPs: stored hashed, 10-minute expiry, 5 attempts, 1 per minute.
- Sessions: HTTP-only cookies, separate cookie and secret for staff and customers.
- Staff are re-checked in the database on every request, so deactivating a manager works immediately.
- CSRF: SameSite cookie plus a required X-MT-CSRF header on every POST/PATCH.
- Deploy tip: keep site and /api on one domain (frontend `vercel.json` rewrite) so SameSite=lax cookies work.

## Phase 4 additions (catalogue, stock, merchants)
1. `npm install` (adds the S3 libraries), then `npm run migrate` (applies 007 promotions). Re-run `npm run seed:demo` to add homepage tags to demo products.
2. Staff open `admin/manage.html`: Products, Stock, Raw materials, Merchants, Banners.
3. Image upload needs an S3-compatible bucket (Cloudflare R2 has a free tier). Fill the S3_* values in `.env` and set STORAGE_MODE=s3. Until then, paste an https:// image address; the server refuses uploads instead of pretending.
4. Who can do what: products, prices, categories, banners = Super Admin. Stock and raw materials = stock.manage. Merchants and purchases = merchants.manage.
5. Incoming goods flow: record purchase (no stock change) then inspect and accept (rejected quantities recorded, only accepted quantities enter stock, accepting twice is refused).

## Phase 5 additions (tailors, production, payroll)
1. `npm run migrate` (applies 008: stores the piece rate on each task, adds the leave-pay policy setting). `npm test` now runs 19 tests.
2. Staff open `admin/people.html`: Tailors, Production, Tailor pay, Employees, Payroll.
3. Rules (all in `src/payroll.js`, with tests):
   - Per-piece tailors are paid for ACCEPTED pieces only, at the rate saved on the task when it was assigned. Rejected and rework pieces are paid only if a manager with payroll permission approves them (the approver is recorded).
   - A task cannot record more completed pieces than required. Example: 20 assigned, 12 done (11 accepted, 1 rejected) leaves 8 pending.
   - Production statuses only move forward: pending, assigned, cutting, stitching, quality inspection, then completed (or rework) and ready for dispatch.
   - Tailor balance = earned - deductions - wages - advances. A wage payment above the balance is refused (record an advance to pay ahead).
   - Employee salary = monthly salary x (present + 0.5 x half days [+ leave days if the "leave is paid" policy is on]) / days in month, minus deductions and advances.
   - Tailor pay and employee salaries are stored separately; `/api/admin/payroll-summary` reports both side by side.
4. Salary figures are hidden from staff without the payroll permission.

## Phase 6 additions (accounts, bag, checkout, orders)
1. `npm run migrate` (009), then in `.env` set PAYMENTS_MODE=mock for simulated online payment (leave it unset to switch online payment OFF) and CRON_SECRET. `npm test` runs 26 tests.
2. Website pages: `cart.html` (bag + checkout), `me.html` (profile, addresses, measurements, orders, wishlist, coupons, payments, notifications). Staff: `admin/orders.html`.
3. First-time setup as Super Admin: Orders page, Settings tab: set business_name, business_gstin, business_address, business_state (needed for invoices and the CGST/SGST/IGST split) and cod_enabled=1 if you want cash on delivery. Delivery charge and free-delivery limit are also there.
4. How an order works:
   - Bag is saved in the database. Prices and stock are always re-read by the server (the browser cannot set a price).
   - "Place order" is one transaction: stock is reserved (default 15 minutes), the coupon use is counted, the order and its items are saved with a snapshot of names and prices.
   - COD: confirmed at once, stock is deducted, cash is marked paid when staff set the order to delivered.
   - Online (simulated for now): stock stays reserved until payment succeeds (then deducted) or fails/expires (then released). Real PhonePe verification replaces the simulation in Phase 7.
   - Made-to-measure items do not use finished-garment stock; confirming the order creates a production task for managers to assign.
   - Pressing "Place order" twice returns the same order (idempotency key).
   - Cancelling an unpaid order puts its stock back. Paid orders are cancelled through refunds (Phase 8).
5. Tax: set per product (`gst_rate`); `prices_include_tax` setting chooses whether shelf prices already include GST.

## Phase 7 additions (PhonePe + couriers)
`npm run migrate` (010). `npm test` runs 33 tests. Every service has its own switch, so you can turn each on separately without changing code:

| Service | Switch in `.env` | Off / development | Live |
|---|---|---|---|
| Online payment | `PAYMENTS_MODE` | unset = off, `mock` = simulated | `phonepe` (needs all PHONEPE_* values and APP_BASE_URL, otherwise it stays OFF) |
| Courier | `SHIPPING_MODE` | unset = off, `mock` = simulated | `shiprocket` or `delhivery` (needs their credentials, otherwise OFF) |
| OTP / email | `NOTIFY_MODE` | `mock` = fixed demo code | not built yet (Phase 8) |

### PhonePe: how a payment is confirmed
1. Customer places an online order: stock is reserved, the order waits for payment.
2. `POST /api/checkout/pay/:orderId` creates a PhonePe payment for the amount of OUR order and returns PhonePe's checkout URL. A second click within 10 minutes reuses it.
3. Customer pays on PhonePe and returns to `payment-result.html?order=ID`. That page never trusts the address: it calls `/api/checkout/verify/:orderId`, and the server asks PhonePe's Order Status API.
4. PhonePe also calls `POST /api/webhooks/phonepe`. We check the Authorization header (SHA256 of username:password), then still ask the Order Status API before acting.
5. The order is confirmed only if the state is COMPLETED and the amount matches exactly. Everything runs once per payment under a row lock (`src/payments/settle.js`).
6. Odd cases are flagged, never silently accepted: amount mismatch, duplicate payment for an already-paid order, late payment after the reservation expired. They show under "Payments needing attention" in Orders > Settings (refunds: Phase 8).
7. Pending payments are re-checked before checkout and by the daily clean-up.

### Go-live checklist for PhonePe
1. Get sandbox credentials from the PhonePe Business dashboard and fill the PHONEPE_* values with PHONEPE_ENV=sandbox and PAYMENTS_MODE=phonepe.
2. In the PhonePe dashboard create a webhook: URL `https://YOUR-API/api/webhooks/phonepe`, choose a username and password, and put the same two values in PHONEPE_WEBHOOK_USER / PHONEPE_WEBHOOK_PASS. Select the checkout order completed and failed events.
3. Test success, failure and a payment left pending in the sandbox. Only then switch to PHONEPE_ENV=production with production credentials.
4. The code was written from PhonePe's current documentation but has NOT been run against a live or sandbox account. Expect to adjust small details during sandbox testing.

### Couriers
- Super Admin sets `pickup_pincode`, `pickup_location_name` (Shiprocket pickup name) and default parcel size/weight in Orders > Settings.
- PIN check on the product page and at checkout, "Book courier" and "Sync courier" per order, and live tracking for the customer all use the active courier. Manual tracking entry still works when no courier is on.
- Courier status moves the order forward only (in transit, out for delivery, delivered), never backwards.
- Shiprocket and Delhivery adapters are also untested with real accounts: Delhivery's create-order fields in particular should be confirmed with them in staging.

## Phase 8 additions (returns, refunds, notifications)
`npm install` (adds nodemailer) then `npm run migrate` (011). `npm test` runs 46 tests. Staff page: `admin/returns.html`. Customer pages: Returns tab in `me.html`.

### Returns, replacements and refunds
- Customer: from a DELIVERED order, "Return / exchange" on an item (return, replacement or refund; reason; quantity; optional photos).
- Rules (all in `src/returns.js`, tested): inside the return window (`return_window_days` setting), not more than was bought, and made-to-measure items only if defective unless the Super Admin turns on `mtm_return_allowed`. Texts of the return and made-to-measure policies are Settings (`policy_return`, `policy_mtm`): the made-to-measure text is shown in the bag BEFORE the customer pays. **Read and edit the default wording before launch.**
- Workflow: submitted > under review > approved/rejected > pickup scheduled > received > inspected > completed (or rejected after inspection). Each step records who did it.
- At inspection a resalable item can be put back in stock (stock history entry; wishlist back-in-stock alert if it was sold out).
- At completion: replacement = stock deducted (or a new production task for made-to-measure); return/refund = a refund of the item price minus its share of any discount (delivery charge is not refunded automatically).

### Refunds
- A refund always belongs to the ORIGINAL payment and can never exceed what was paid (counting earlier and pending refunds). Two staff cannot refund the same money twice (row lock + unique refund id).
- Online (PhonePe): sent to PhonePe's refund API with our own unique id; states pending/completed/failed; checked by the webhook, the "Check status" button, and the daily job. A call whose outcome is unknown stays PENDING and is retried safely with the same id.
- Cash on delivery: staff pay the customer back (bank/UPI) and record the reference. Simulated payments get simulated refunds.
- Cancelling a PAID order (customer before packing, or staff) now returns the stock and refunds the full payment automatically.
- Flagged late/duplicate payments from Phase 7 can be refunded from "Payments to review".
- Not yet tested against a real PhonePe account (sandbox first).

### Notifications
- Always: an in-app notification. Outside messages are written to an outbox, then sent after the action completes. Statuses: simulated (mock), sent (real provider accepted), failed (with the error).
- Order, payment, shipping, delivery, return and refund messages: sent to the channels the customer chose and verified. Price-drop, back-in-stock and coupon messages: ONLY to customers who opted in (alerts consent / offers consent). WhatsApp only if the customer ticked it.
- Channel switches in `.env`: EMAIL_MODE (mock | smtp: real email works now through any SMTP server), SMS_MODE and WHATSAPP_MODE (mock | off; a real SMS/WhatsApp provider is not built: pick a provider, then add one function in `src/notify.js`). OTP codes use the same switches per channel, so you can turn real email OTP on while SMS stays in mock.
- Browser push notifications are not built.
- Staff alerts (low stock, new orders, return requests, failed payments, refunds not finished, tasks needing a tailor, overdue production, merchant dues, pending tailor wages) are computed live on the dashboard, only for areas the person may see.
- On Vercel's free plan the scheduled job runs once a day, so queued messages are mostly sent at the end of each request (a few at a time); the daily job and the "Send pending messages" button mop up the rest.

## Phase 9 additions (reports, finance, security)
`npm run migrate` (012). `npm test` runs 52 tests. Staff page: `admin/reports.html` (Charts, Reports and export, Finance, Expenses, Audit log). Set `REPORT_TZ` in `.env` (default +05:30, India): "today" and daily/weekly/monthly reports follow the shop's calendar, not the server's.

- **Charts** (no library, drawn as SVG): daily sales, monthly sales, revenue trend after refunds, best sellers, category sales, tailor-wise production, merchant purchase trend, inventory movement, expenses and payments. A chart you are not allowed to see says so instead of showing data. Date filters apply to every chart and report.
- **Reports and CSV export**: sales, products, categories, production, merchant purchases, merchant summary, inventory movement, current stock value, orders, expenses, finance statement, GST summary, audit log. Each export is written to the audit log. CSV cells that start with = + - @ are neutralised so spreadsheets cannot run them.
- **Who sees what**: operational reports follow manager permissions (reports.view, stock.manage, merchants.manage, tailors.manage, customers.manage). Money, salary, profit, GST, expenses and the audit log are Super Admin only.
- **Finance statement** (daily, weekly, monthly, yearly): money received (online + cash on delivery collected), refunds paid, merchant payments, tailor wages and advances, salaries, expenses by category (including courier charges and gateway fees you enter from your bills), net cash flow. Plus info lines: discounts given, GST included in sales, receivables (confirmed but unpaid orders) and payables (merchants, salaries, tailors). Simulated payments are always left out.
- **GST**: tax rates are per product (`gst_rate`), never hardcoded; the GST summary groups sales and tax by rate. This is a management summary: have your accountant check it before filing.
- **Security**: account lockout after 5 wrong passwords (15 minutes), request log without secrets, strict browser security headers in the website `vercel.json`, and `SECURITY.md` listing every requirement from your brief with where it is done and the known gaps.

## Phase 10 additions (tests, deployment, documentation)
- `npm test`: 68 rule, schema and permission tests (no database). `npm run test:integration`: 9 end-to-end tests on a throwaway `*_test` database (never run yet).
- `npm run remove:demo` (hides/removes demo products and the demo customer), `npm run backup` (database copy).
- Production safety: `NODE_ENV=production` blocks simulated payments, logs loud CONFIG ERROR/WARNING lines for development leftovers, and shows them in Orders > Settings.
- Readable product addresses: `/p/<slug>` (website rewrite), canonical link, product structured data, `/sitemap.xml` (from `/api/sitemap.xml`), `robots.txt`. Set `APP_BASE_URL` for the sitemap.
- Guides in the `docs` folder of the zip: `PROJECT_GUIDE.md`, `DEPLOYMENT.md`, `TESTING.md`, `GAPS.md`.

## Phase 11 additions (storefront and admin completion)
`npm run migrate` (013: pages, contact messages, newsletter). `npm test` now runs 73 tests.
- **Public API:** `/api/shop/products` (filters + sort + pages), `/api/shop/facets`, `/api/shop/suggest`, `/api/shop/by-ids`, `/api/shop/recommended`, `/api/pages/:slug`, `/api/contact`, `/api/newsletter`. All filter values are query parameters; sort choices come from a fixed list (`src/shopquery.js`, tested).
- **Reviews:** `POST /api/me/reviews` only for customers who received the product; reviews wait for staff approval.
- **Staff:** `admin/storefront.html` (customers, reviews, contact messages, pages, newsletter list); `admin/manage.html` now has Edit product, add colour/size, categories, merchant statement/edit; `admin/people.html` has tailor and employee edits.
- **Spam protection:** the contact form and newsletter are limited to 5 per hour per address and the contact form has a hidden trap field.

## Real SMS (MSG91)
`SMS_MODE=msg91` sends verification codes (and, if you add a template, general messages) through MSG91's v5 flow API (`src/sms.js`). Needs `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID_OTP`; Indian DLT-registered templates are required by law. A failed send shows in the message log with a short error and never includes the key or the code. 77 tests pass; the live call is untested.

## Scheduled sales, wishlist move, reference photos
`npm run migrate` (014). `npm test` runs 81 tests.
- **Scheduled sales** (Orders > Scheduled sales, Super Admin): a percentage (1 to 90) off for a period, for the whole shop or one category (a parent category covers its sub-categories). The base price never changes. `src/pricing.js` `effective()` is used by EVERY customer-facing price (shop, product page, homepage, wishlist, bag, checkout), and a test fails if any of those queries read the raw price instead. Overlapping sales: the bigger discount wins. Coupons still apply on top. Times are the shop's local time (`REPORT_TZ`). Orders keep the price paid at the time.
- **Wishlist "Move to bag":** moves straight away when only one size is in stock, otherwise opens the product page to choose.
- **Reference photos** (made-to-measure): up to 3 images uploaded to the `tailoring/` folder of your bucket; they travel with the measurements to the production task and show on its details page. Needs `STORAGE_MODE=s3`.

## Staff two-factor sign-in
`npm run migrate` (015). `npm test` runs 89 tests. Set `TOTP_ENC_KEY` (64 hex characters), sign in, and use dashboard > Two-factor sign-in. Sign-in then has two steps (password, then the 6-digit code or a recovery code). Details in `SECURITY.md`. `src/totp.js` uses only Node's crypto and passes the RFC 6238 test values.

## Remaining brief features (migration 016, `npm install` for web-push)
`npm run migrate`; `npm test` runs 95 tests.
- **Gift vouchers** (Orders > Coupons, switch on `gift_vouchers_enabled`): a code with a balance used like a coupon; balance restored once if the order is cancelled, fails or expires.
- **Referrals** (`referral_enabled`): sign-up code (or `account.html?ref=CODE`); both customers get a single-use coupon after the referred customer's FIRST delivered order; one reward per referred customer.
- **Shop**: brand filter. **Admin**: delete product photos, hide/show colours and sizes, brand on products, "supplied to us" list per merchant, private supplier invoice upload and signed links.
- **Courier webhook** `/api/webhooks/courier` (secret header), optional courier charge at booking, optional estimated gateway fee as an expense.
- **Admin-switchable** online payment and courier provider (`src/runtime.js`, 30-second cache).
- **WhatsApp** (Meta Cloud API, `src/whatsapp.js`) and **browser push** (`src/push.js`, `sw.js`), each opt-in per customer.
- **Look and feel**: one-time branded splash, soft page fade, shimmering placeholders, subtle card tilt, and a drag-to-turn 3D cloth view (Three.js) on the product page.

## Static safety checks (run with `npm test`, no database needed)
`tests/migrations.test.js`, `tests/contract.test.js` and `tests/pages.test.js` read the SQL, the server routes and the website pages together. They each fail when a mistake is planted (checked), so a pass means something. 105 tests pass. They do NOT replace running the app: `npm run test:integration` and the manual test plan are still needed.

## Small additions
- **Own price per colour/size**: Manage > Edit product > Set price (empty = product price). The product page, bag and checkout all use it (and any running sale on top).
- **Size guide**: the product page links to the editable Size guide page (Customers & content > Pages).
- **Daily summary email** to the Super Admin from the daily job (`src/alerts.js`).

## Doctor and manual
`npm run doctor` checks the setup (packages, .env, database, migrations, Super Admin, settings) and prints what to fix. `docs/OWNER_MANUAL.md` is the day-to-day guide for the shop owner.

## Gift vouchers sold online (migration 017)
`products.is_digital`: a digital product has no delivery. The admin button creates a "Gift voucher" product (one choice per amount). Buying it: online payment only, no coupon, no sale discount, no delivery charge; when payment is confirmed one voucher code per unit is created (face value = price paid, 12 months), sent by message, and the order is marked delivered. Vouchers cannot be returned.

## More static checks
`tests/imports.test.js` (imports match exports) and `tests/smoke.test.js` (every route handler runs once against a fake database and must not hit a missing variable or function) join the migration, contract and page checks. Each was proven to fail on a planted mistake. 109 tests pass.
