# What is NOT built, or not proven (compared with your PDF)

**Honest status:** every feature in your PDF now has code. What is missing is PROOF: nothing has been run against a real database, a browser, or any paid account (PhonePe, couriers, MSG91, WhatsApp, push). Expect small bugs on the first real run.

## A. Before real customers
1. Run `npm test`, then `npm run test:integration` on a throwaway database, then the manual test plan in `TESTING.md`.
2. Sandbox/staging tests: PhonePe, Shiprocket, Delhivery, MSG91 (needs your DLT registration), and, if you switch them on, WhatsApp and browser push.
3. Replace my placeholder text: About, Shipping, Returns, Privacy, Terms, FAQ, Size guide, and the two return policies. Privacy and terms ideally with a lawyer.

## B. Built from the brief, never run
Everything in `README.md` (backend) phase sections: shop, checkout, payments, refunds, returns, tailoring and payroll, finance, reports, 2FA, scheduled sales, sale prices, referrals, gift vouchers, WhatsApp, browser notifications, private supplier invoices, courier status webhooks, switchable services, loading animation and page transitions, 3D fabric view.

## C. Known limits (deliberate, or not worth guessing)
- **Gift vouchers** can be issued by staff or bought online (Orders > Coupons > "Create the Gift voucher product"). Online purchase is paid online only, never discounted, valid 12 months, final (no returns). A voucher acts as a discount when used, so ask your accountant about GST on vouchers.
- **Gateway fees are an ESTIMATE** (`gateway_fee_percent` setting, off by default); the real fee comes from your PhonePe statement. **Courier charges** are typed in when you book (optional).
- **Referral rewards** are paid at the first delivered order; a later return does not claw the coupon back.
- **WhatsApp and SMS** use one generic template each (one text variable). Per-event approved templates would give nicer messages.
- **Staff alerts** appear live on the dashboard, and a once-a-day summary email goes to the Super Admin (sent by the daily job; on Vercel's free plan that job runs once a day). Managers do not get emails.
- **API keys and secrets** are environment variables, not editable in the admin panel (on purpose, for safety).
