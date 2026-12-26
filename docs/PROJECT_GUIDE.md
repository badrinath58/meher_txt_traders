# Project guide: how it works, and how to explain it

## 1. Big picture
```
 Customer ──► index / product / cart / me pages ─┐                               ┌─► PhonePe   (pay, refund) ◄─ webhook
 Staff    ──► admin/*.html ──────────────────────┴─ api.js ─► Express API ─► MySQL├─► Shiprocket / Delhivery
 (plain HTML, CSS, JavaScript)      (the ONLY place that talks to the server)    ├─► SMTP email
                                                                                 └─► S3 storage (photos)
```
**Rule of the whole project:** the browser only *asks*; the server *decides* (prices, stock, who may do what, whether a payment is real).

## 2. Folder map
```
meher-textile/                website (static)            meher-textile-backend/        API
  index, product, cart, me,     js/  api.js (all server calls)    server.js   app set-up and security middleware
  account, payment-result       js/  main, product, cart, me ...  api/index.js  Vercel entry point
  admin/  dashboard, manage,    css/ assets/                      db/migrations/*.sql  the whole schema, in order
          people, orders,       vercel.json  rewrites + headers   src/auth.js authz.js  sign-in, permissions
          returns, reports                                         src/orderflow.js  reserve / confirm / cancel stock
                                                                   src/checkout.js returns.js payroll.js reportutil.js  money rules
                                                                   src/payments/  PhonePe + settle    src/shipping/  couriers
                                                                   src/routes/*.js  the API    tests/  109 rule tests + 10 database tests
```
## 3. Life of an order
```
 Bag ─► Place order = ONE database transaction: check stock, reserve it, count the coupon, save order + items (prices copied)
   ├─ Cash on delivery ─► confirmed now (stock deducted) ─► processing ─► dispatched ─► delivered (cash marked paid)
   └─ Online ─► PhonePe page ─► our server asks PhonePe ─► COMPLETED and amount equal? ─► confirmed (stock deducted)
                                        └─ failed / timed out ─► stock released, order cancelled
 Made-to-measure item, once confirmed ─► production task ─► tailor ─► accepted pieces ─► wages
 Delivered ─► return request ─► review ─► pickup ─► inspection (restock) ─► refund to the ORIGINAL payment / replacement
```
## 4. Where each important rule lives
| Rule | File |
|---|---|
| Never oversell; deduct stock only when confirmed | `orderflow.js` (row locks `FOR UPDATE`), CHECK constraints in `002_catalog.sql` |
| Pressing "Place order" twice = one order | `orders.idempotency_key` (009), `routes/checkout.js` |
| A payment is real only if PhonePe says so, for the right amount, once | `payments/settle.js`, `payments/phonepe.js` |
| Exactly one Super Admin | unique `users.super_flag` (001) |
| Deactivated manager is out immediately | `auth.js` re-reads the user on every request |
| Customers see only their own data | every query in `routes/me.js` filters by the signed-in customer (checked by `tests/routes.test.js`) |
| Tailors are paid for accepted pieces only | `payroll.js`, rate copied onto the task (008) |
| Refund never exceeds payment | `returns.capRefund`, `refunds.planRefund` |
| Opt-in alerts only | `notifyrules.js` |
| Prices/GST are not hardcoded | `products.gst_rate`, `settings`, `checkout.calcTotals` |

## 4b. Likely viva questions (short answers)
1. *Why MySQL, not LocalStorage?* Shared, permanent, many users at once, transactions and constraints; LocalStorage is per browser and editable by the user.
2. *How do you stop overselling?* Reserve stock inside a transaction with row locks; the database also refuses negative stock.
3. *What is a transaction?* A group of changes that all succeed or all roll back (e.g. order + items + reservation).
4. *How do you know a payment really happened?* The server asks PhonePe's status API; the browser's return page and the webhook only trigger that check.
5. *Why check the amount?* A completed payment for the wrong amount must not confirm an order.
6. *What stops duplicate payments?* Unique transaction ids, a lock per payment, `confirmed_at` set once; extra payments are flagged for refund.
7. *Why three login systems?* Staff and customers have different tables, cookies and secrets, so one can never act as the other.
8. *How are passwords stored?* bcrypt hashes (never the password); OTPs are hashed too.
9. *Protection from SQL injection / XSS / CSRF?* Parameterised queries; escaping every value placed in a page plus a strict Content-Security-Policy; SameSite cookies plus a required header.
10. *Why is the price copied into the order?* Later price changes must not change old orders or invoices.
11. *Why is the tailor's rate copied onto the task?* A later rate change must not rewrite earnings already made.
12. *What are the "mock" modes?* Safe simulations so the whole flow can be tested without credentials; in production simulated payments are blocked.
13. *How are reports kept correct across time zones?* They group by the shop's calendar (`REPORT_TZ`), not the server's.
14. *What would you improve?* See `GAPS.md`.

## 5. Everyday jobs
| Job | How |
|---|---|
| Add a manager | dashboard > Managers > add (password 12+ characters); deactivate there too |
| Change delivery charge, COD, return window, business details | Orders > Settings |
| Change a price | edit the product (see GAPS: the edit screen is not built; the API `PATCH /api/admin/products/:id` works) |
| Add a new database column | write a NEW numbered file in `db/migrations`, run `npm run migrate` (never edit an old one) |
| Rotate a secret | change the value on Vercel and redeploy (this signs everyone out) |
| Add an SMS provider | add a branch in `deliver()` in `src/notify.js`, then set `SMS_MODE` |
| Find who did something | Reports > Audit log |
