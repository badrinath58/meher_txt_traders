# Testing

## Automated (run `npm test` in `meher-textile-backend`; no database needed)
| Suite | What it proves |
|---|---|
| stock, checkout, payroll, returns, reports, integrations, configcheck | the business rules as plain functions: stock can't go negative, coupon/GST/delivery maths, tailor pay only for accepted pieces, return window and refund caps, PhonePe amount/state/webhook checks, CSV safety, production config checks |
| schema | every table and column used by an INSERT/UPDATE exists in the migrations; no request data is glued into SQL |
| migrations | replays the SQL migrations in order and checks what MySQL itself would reject: foreign keys to tables that do not exist yet, mismatched key types, a CHECK on a column with a cascading foreign key (MySQL error 3823), reserved words, DEFAULT on TEXT/JSON columns |
| contract | every server call the website makes (about 150) matches a real backend route AND method |
| pages | every element id a page's scripts look for exists on that page; no page loads two scripts that define the same name |
| imports | every name one backend file imports from another really is exported there (a wrong name silently becomes `undefined`) |
| smoke | runs all ~186 route handlers once against a fake database and fails on any "x is not defined" / "x is not a function" |
| routes | every staff route names its permission; customer/staff sessions never mix; webhook checks its secret; customer queries are limited to the signed-in customer |
Last run here: 109 passed, 10 skipped (the 10 are the database tests) (the skipped ones are the database tests below).

## Automated, needs a real database (`npm run test:integration`)
Set `TEST_DB_HOST/USER/PASSWORD/NAME` (name must end in `_test`: it WIPES that database). Nine end-to-end tests: last item can't be sold twice (two shoppers at once), "Place order" twice makes one order, unverified customers can't order, cancelling restores stock, a simulated payment confirms once, a wrong PhonePe amount never confirms and a right one counts once, refunds can't exceed the payment, customers can't see each other's orders, staff permissions and instant deactivation. **These were written but never run (no database was available while building). Run them first and send me any failure.**

## Manual test plan (do before launch, on desktop and a phone, in Chrome + Safari/Firefox)
| # | Workflow | Expected |
|---|---|---|
| 1 | Register, verify email + mobile, sign in, sign out, forgot password | codes expire after 10 min; 5 wrong tries block the code; 5 wrong passwords lock 15 min |
| 2 | Staff sign-in; create a manager; deactivate them | manager is signed out on the next click; Super Admin can't be changed |
| 3 | Add a product with colours/sizes/photos/GST | shows on the website; stock matches what you entered |
| 4 | Product page: pick colour and size, quantity, PIN check, wishlist | sold-out sizes disabled; price/discount correct |
| 5 | Made-to-measure item: fill measurements, add to bag, order | policy text shown first; production task appears after confirmation |
| 6 | COD order | stock drops by the quantity; invoice opens; delivered marks cash paid |
| 7 | Online order, sandbox PhonePe: success | order confirmed only after the server check; stock deducted once |
| 8 | Online order: fail, and leave one pending | stock released after failure / after expiry |
| 9 | Same order, click "Place order" twice | one order |
| 10 | Coupon: valid, expired, below minimum, used up | correct messages; total never negative |
| 11 | Cancel an unpaid order / a paid order | stock returns; paid order gets a full refund |
| 12 | Delivered order: return, replacement, refund through all steps | restock at inspection; refund can't exceed the payment; customer sees status |
| 13 | Merchant purchase: record, inspect with rejected items, accept; pay partly; overpay | only accepted quantity enters stock; overpay refused |
| 14 | Tailor: assign, record daily work (including rejected), approve a rejected piece, pay wages/advance | rejected pieces unpaid until approved; wage above balance refused |
| 15 | Employee: attendance, generate salary, part-pay | net = salary x days / month minus deductions |
| 16 | Courier: book (staging), sync, customer tracking | order moves forward only |
| 17 | Reports: change dates, open every chart, export each CSV in Excel | numbers match the orders you made; no formula runs from a cell |
| 18 | Manager sign-in | no finance, audit log, salaries, settings anywhere (menu or direct address) |
| 19 | Customer A tries customer B's order address | not found |
| 20 | Messages | order/refund messages follow the customer's channel choices; price-drop/coupon only to opted-in customers |
| 21 | Backup, then restore into the test database | row counts match |
| 22 | Slow connection / phone | pages usable; no horizontal scrolling |
| 23 | Shop page: category, search, price, size, colour, in-stock, each sort, next page | results match the filter; the address can be shared |
| 24 | Type in the search box; open a suggestion; press Enter | suggestions appear after 2 letters; recent searches show when the box is empty |
| 25 | Open a product, go back to the homepage | it appears under "Recently viewed"; related products show on the product page |
| 26 | Footer pages, contact form (send one), newsletter (subscribe) | text shows; the message appears in Admin > Contact messages; the email appears in Newsletter |
| 27 | Review: a customer who received the product writes one; another who did not tries | first is accepted and waits for approval; second is refused; approving shows it on the product and homepage |
| 28 | Admin: edit a product price down | wishlist customers who opted in to price-drop alerts get a message; others do not |
| 29 | Admin: deactivate a customer | they are signed out on the next click and cannot sign in |
| 30 | Schedule a 20% sale on one category for the next hour; check shop page, product page, bag and checkout; then wait for it to end | the same lower price everywhere while it runs; original price after; old orders keep what was paid |
| 31 | Wishlist: "Move to bag" with one size in stock, with several, with none | moves / opens product page / says out of stock |
| 32 | Made-to-measure order with a reference photo | the manager sees measurements and the photo link on the production task |
| 33 | Staff 2FA: set up, sign out, sign in with password + code; reuse the same code; use a recovery code; wrong code 5 times | code works once; recovery code works once; wrong codes lock the account for 15 minutes |
| 34 | Super Admin resets a manager's 2FA; manager signs in with the password only | works; the audit log shows the reset |
| 35 | Gift voucher: switch on, issue one, use part of it, cancel that order | balance goes down, then comes back once; check balance in My account > Coupons |
| 36 | Referral: switch on, sign up with a friend's code, deliver the friend's first order | both get a coupon, only they can use theirs; a second order gives nothing |
| 37 | Shop: brand filter with other filters | results match |
| 38 | Admin: delete a photo, hide a colour/size, edit brand | shop reflects it; old orders keep their items |
| 39 | Supplier invoice: upload a PDF with a purchase, open it from the purchases list | opens through a short-lived link; the file is not publicly reachable |
| 40 | Courier webhook: call it with the secret and a tracking number, then without the secret | status updates; the second call is refused |
| 41 | Browser notifications: allow in My account, place an order change | a notification appears; unticking stops them |
| 42 | Product page: open the 3D view, drag, switch colour; turn on "reduce motion" | cloth turns, colour changes; still when reduce-motion is on |
| 43 | Admin Settings: switch online payments off, choose a courier | checkout hides online payment within ~30 seconds; the courier changes |
| 44 | Give ONE colour/size its own price (Manage > Edit product > Set price); open that product, switch colours | the price follows the chosen colour/size; the bag and checkout use the same price |
| 45 | Product page: click Size guide | the editable Size guide page opens in a new tab |
| 46 | Trigger the daily job (`/api/internal/release-expired` with the secret) with something needing attention | the Super Admin gets one summary email (or a "simulated" row in the message log in mock mode) |
| 47 | Gift voucher product: create it, buy one online, try COD, try a coupon, use the emailed code on another order, cancel that order | COD and coupon refused; code arrives once; balance drops then returns on cancel; voucher cannot be returned |
