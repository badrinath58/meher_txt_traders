# Owner's manual: running the shop day to day

Staff sign in at `yourshop.com/admin/index.html`. The top bar of every staff page links to the others:
**Dashboard** (cards, alerts, managers, two-factor) · **Manage** (products, stock, raw materials, merchants, banners) · **People** (tailors, production, tailor pay, employees, payroll) · **Orders** (orders, coupons and gift vouchers, scheduled sales, settings) · **Returns** (returns, refunds, payments to review, message log) · **Reports** (charts, exports, finance, expenses, audit log) · **Customers & content** (customers, reviews, contact messages, website pages, newsletter).
Managers see only what the Super Admin allowed. Money, salary, finance, settings and the audit log are Super Admin only.

## Every morning (5 minutes)
1. **Dashboard > Needs attention**: low stock, new orders, return requests, failed or odd payments, unfinished refunds, tasks without a tailor, overdue production, unpaid merchants, pending wages. Click an item to go there.
2. **Orders**: process the new orders (see below).
3. **Returns > Message log**: any message with status `failed`? The error says why. Press "Send pending messages" if some are waiting.

## Orders
| I want to... | Where |
|---|---|
| See today's orders / search by number, name, email | Orders > Orders |
| Pack and ship | Orders > "Book courier" (or "Tracking" to type a courier and number by hand), then "Next status" |
| Update the customer | "Next status": placed, payment confirmed, processing, packing, dispatched, in transit, out for delivery, delivered. The customer gets a message each time |
| Cancel | "Cancel": stock returns; a paid order is refunded in full automatically |
| Print an invoice | "Details" > "Open invoice" |
| Made-to-measure order | A production task appears by itself after confirmation: People > Production > assign a tailor |
Cash-on-delivery orders become **paid** when you mark them **delivered**.

## Products and stock (Manage)
- **New product:** Manage > Products > Add product. Colours as `Sand:#C9B79C, Navy:#1F2A44`, sizes as `S,M,L,XL`, opening quantity and cost, GST %, homepage tags (new, offer, trend, best, featured). Then add photos (front, back, side, fabric) by pasting an address or uploading.
- **Change price, description, brand, GST, tags; give one colour/size its own price; hide a colour/size; delete a photo:** click **Edit** on the product.
- **Stock goes up or down by hand:** Manage > Stock > adjustment (needs a reason), damaged, customer return. Every change is kept in the history.
- **Goods arrive from a merchant:** Manage > Merchants > "Record incoming goods", then **Inspect and accept** and enter any rejected quantity. Only accepted quantity enters stock. Attach the supplier's invoice file if you have it. Pay the merchant in "Pay a merchant" (part payments are fine).
- **Raw materials** (fabric, buttons...): Manage > Raw materials. Use "Adjust" when fabric is used.
- **Homepage banners:** Manage > Banners, with a start and end time.

## Offers
- **Coupons:** Orders > Coupons (percent or flat, minimum order, uses, end date). "Announce" tells customers who agreed to offers.
- **Sale on a date range:** Orders > Scheduled sales (whole shop or one category). It starts and ends by itself.
- **Gift vouchers:** switch on `gift_vouchers_enabled` in Settings. Either issue one yourself (Orders > Coupons > Issue voucher) or let customers buy them: Orders > Coupons > "Create the Gift voucher product" adds a shop product with one choice per amount. A bought voucher is paid online, the code is emailed when payment is confirmed, it is valid 12 months and cannot be returned. If a purchase must be undone, switch the voucher off in Orders > Coupons and refund the customer by hand.
- **Referrals:** switch on `referral_enabled` in Settings and set the two reward amounts.

## Tailors, staff and wages (People)
- **Tailors:** add with per-garment rate or monthly salary. **Production:** create or assign a task, press "Record work" each day (completed, accepted, rejected, rework), move the status forward, "Details" shows measurements and the customer's reference photos.
- **Rejected pieces are not paid** unless you press "Approve pay" on that day's record.
- **Pay a tailor:** Tailor pay > choose tailor and month > Show statement > record wage, advance or deduction. A wage above what is owed is refused.
- **Employees:** add, mark attendance (present, absent, half day, leave). **Payroll:** choose the month, "Generate salary" (days present decide the amount), then "Pay". Whether leave days are paid is the checkbox at the bottom of the Payroll tab.

## Returns and refunds (Returns)
Walk each request forward: Start review > Approve (or Reject with a reason) > Schedule pickup > Mark received > Inspect (passed? fit to sell again?) > Complete. Completing creates the **refund** (to the original payment) or the replacement. **Refunds** tab: online refunds go through PhonePe ("Check status" if pending); for cash-on-delivery you pay the customer by bank/UPI yourself and press "Mark paid" with the reference. **Payments to review** lists late or duplicate payments, with "Refund in full".

## Money (Reports, Super Admin)
- **Finance:** pick daily/weekly/monthly/yearly and a date for money in and out, expenses, GST included, and what is still owed. Download it as CSV.
- **Expenses:** type in rent, electricity, courier bills, gateway fees and so on. Wages, salaries, merchant payments and refunds are already counted.
- **Reports and export:** sales, best sellers, categories, production, purchases, stock value, orders, GST summary, subscribers, audit log, all as CSV.
- Treat these as management numbers. Your accountant files the GST.

## Website content and customers
- **Customers & content > Pages:** edit About, Shipping, Returns, Privacy, Terms, FAQ and Size guide. The return window and the return/made-to-measure policies are in Orders > Settings.
- **Reviews** wait for your approval. **Contact messages** appear there: mark them done after you reply. **Customers:** search, deactivate (they are signed out immediately).

## Settings you will use (Orders > Settings, Super Admin)
Business name, GST number, address and state (on invoices), delivery charge and free-delivery limit, `cod_enabled`, return window, `mtm_return_allowed`, `online_payments_enabled` (an emergency off-switch), `shipping_provider`, pickup details for the courier, and the sale/voucher/referral switches. Passwords and API keys are NOT here on purpose; they live in the server's environment.

## Safety habits
- Turn on two-factor sign-in for the Super Admin (Dashboard).
- Create a manager for each person; never share one login. Deactivate people who leave: it works instantly.
- Take a backup every week (`npm run backup`) and keep a copy away from the computer. Try a restore once.
- The audit log (Reports > Audit log) shows who changed prices, stock, payments, refunds and settings.

## If something looks wrong
Run `npm run doctor` on the server's machine: it lists what is missing in plain words. Then read `docs/DEPLOYMENT.md` ("When something breaks").
