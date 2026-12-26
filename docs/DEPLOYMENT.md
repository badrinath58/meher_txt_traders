# Deployment guide (Vercel + managed MySQL)

## The picture
```
 Browser ──► Website (static files, Vercel) ──/api/*──► API (Node + Express, Vercel functions) ──► MySQL 8 (managed, separate)
                                                              │
                                                              ├──► PhonePe (create payment, refunds)  ◄── webhook ── PhonePe
                                                              ├──► Shiprocket / Delhivery (PIN check, booking, tracking)
                                                              ├──► SMTP server (email)         └──► S3 storage (product + return photos)
```
The website forwards `/api/*` to the API (rewrite in `meher-textile/vercel.json`), so the browser only ever talks to ONE domain and the login cookie stays first-party.

## Before you start (accounts)
Vercel · a managed **MySQL 8** database · an S3-compatible storage bucket (for example Cloudflare R2) · PhonePe merchant account · Shiprocket and/or Delhivery account · an SMTP email account · a domain name.
Check each provider's *current* pricing and terms yourself. In particular, Vercel's free "Hobby" plan is meant for personal, non-commercial use, so a real shop will probably need a paid plan.

## Steps
1. **Database.** Create two empty MySQL 8 databases: `meher_textile` (real) and `meher_textile_test` (throwaway, for tests). Note host, port, user, password. Turn on the provider's automatic backups. If you choose a "MySQL-compatible" product instead of real MySQL, run the migrations and the integration tests on it first: small differences exist.
2. **Local setup.** In `meher-textile-backend`: `npm install`, copy `.env.example` to `.env`, fill the DB values (`DB_SSL=true` for most providers) and two different secrets (generate each with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`).
3. **Run the tests.** `npm test` (no database needed). Then `npm run test:integration` after setting `TEST_DB_HOST`, `TEST_DB_USER`, `TEST_DB_PASSWORD`, `TEST_DB_NAME=meher_textile_test`.
4. **Create the real tables.** Point `.env` at the REAL database and run `npm run migrate`. Then put `SUPER_ADMIN_NAME/EMAIL/PASSWORD` (12+ characters) in `.env`, run `npm run create:super-admin`, and DELETE the password line. Do NOT run `seed:demo` on the real database.
5. **Image storage.** Create a bucket, make its files publicly readable (or give it a public domain), create an access key, and add a CORS rule that allows `PUT` from your website origin, for example:
   `[{"AllowedOrigins":["https://www.YOURDOMAIN.com"],"AllowedMethods":["PUT"],"AllowedHeaders":["content-type"],"MaxAgeSeconds":3600}]` (write it in your provider's format). Set `STORAGE_MODE=s3` and the `S3_*` values.
6. **Deploy the API.** Vercel > Add project > import the repository > **Root Directory `meher-textile-backend`** > add every environment variable from the table below > Deploy. Open `https://<api-project>.vercel.app/api/health`: it should say `{"ok":true}`.
7. **Deploy the website.** Second Vercel project, **Root Directory `meher-textile`**. First edit `vercel.json` (replace both `YOUR-API-PROJECT` with your API project's address) and `robots.txt` (your domain), and in `js/config.js` set `apiBase: ""`. Deploy.
8. **Domain and HTTPS.** Add your domain to the WEBSITE project in Vercel (it issues the certificate). Then set `APP_BASE_URL` and `FRONTEND_ORIGIN` on the API project to `https://www.YOURDOMAIN.com` and redeploy it.
9. **First-time shop setup** (sign in at `/admin/index.html`): Orders > Settings: fill `business_name`, `business_gstin`, `business_address`, `business_state`, delivery charge, free-delivery limit, `cod_enabled`, return window, and READ AND EDIT the return and made-to-measure policy texts. Then add categories, products (with photos and GST rate), merchants, tailors, employees, managers.
10. **PhonePe.** Start in the sandbox: `PAYMENTS_MODE=phonepe`, `PHONEPE_ENV=sandbox`, sandbox credentials, `APP_BASE_URL`. In the PhonePe dashboard create a webhook to `https://<api-project>.vercel.app/api/webhooks/phonepe` (use the API address directly), choose a username and password, and put the same two values in `PHONEPE_WEBHOOK_USER` / `PHONEPE_WEBHOOK_PASS`. Test a successful payment, a failed one, and one you leave pending. Only after that switch to production credentials and `PHONEPE_ENV=production`.
11. **Courier.** Set `pickup_pincode`, `pickup_location_name` and parcel defaults in Orders > Settings, then `SHIPPING_MODE=shiprocket` or `delhivery` with its credentials (staging first for Delhivery).
12. **Messages.** `EMAIL_MODE=smtp` with the SMTP values sends real email. For real SMS use MSG91 (`SMS_MODE=msg91`):
    - Create an MSG91 account and complete the Indian **DLT** registration (entity, sender id, templates). This takes days, so start early.
    - Create an **OTP template** with one variable (for example `Your Meher Textile Traders code is ##var1##. It expires in 10 minutes.`) and note its template id.
    - Optionally create a second template with ONE variable for general messages (`MSG91_TEMPLATE_ID_NOTIFY`). Without it, only verification codes go by SMS; order updates still reach customers by email and in the app.
    - Set `SMS_MODE=msg91`, `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID_OTP` (and the variable names if yours are not `var1`). Send yourself a test code before launch. MSG91's own price list and rules apply; check them.
13. **Optional extras** (each has its own switch; leave off until you are ready):
    - **WhatsApp** (`WHATSAPP_MODE=cloud`): create a WhatsApp Business account, get a template with ONE text variable approved by Meta, set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TOKEN`, `WHATSAPP_TEMPLATE_NAME`. Customers must tick WhatsApp in their account to receive anything.
    - **Browser notifications** (`PUSH_MODE=webpush`): run `npx web-push generate-vapid-keys`, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (a mailto: address). Needs HTTPS. Customers tick "Browser notifications" in their account.
    - **Courier status pushes:** set `COURIER_WEBHOOK_SECRET`, and in your courier's dashboard add a webhook to `https://<api-project>.vercel.app/api/webhooks/courier` sending that secret in the `x-api-key` header. The server only reads the tracking number and then asks the courier for the real status. (Without it, staff press Sync.)
    - **Supplier invoice files:** create a SECOND bucket that is PRIVATE (no public access), set `S3_PRIVATE_BUCKET` (same access keys), and give it the same CORS rule for `PUT`.
    - **Gift vouchers, referrals, online-payment switch, courier choice, estimated gateway fee:** Orders > Settings (`gift_vouchers_enabled`, `referral_enabled`, `referral_reward_referrer`, `referral_reward_referee`, `online_payments_enabled`, `shipping_provider`, `gateway_fee_percent`). These change without a redeploy (within 30 seconds). API keys and secrets stay in environment variables on purpose: they must never be stored where the admin panel can show them.
14. **Turn on two-factor sign-in** for the Super Admin: set `TOTP_ENC_KEY`, redeploy, sign in, dashboard > Two-factor sign-in > set up, and save the recovery codes.
15. **Check the panel.** Orders > Settings shows what is ON and lists PROBLEMS and warnings. In production it must show no PROBLEM lines.

## Go-live blockers (do not launch until these are done)
- **Real SMS.** Customers must verify their mobile number to order. In mock mode every code is `123456`, which means anyone could verify any number. An MSG91 adapter now exists (step 12) but has never been tested against a real account, and it needs your DLT registration first. Use another provider? Add one `deliver` branch in `src/notify.js`.
- **Sandbox testing of PhonePe, Shiprocket and Delhivery.** The code was written from their documentation and has never been run against real accounts.
- **Storefront gaps** listed in `GAPS.md` (for example category and search pages).

## Environment variables
| Name | Needed | Production value |
|---|---|---|
| DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME | yes | from your MySQL provider |
| DB_SSL | yes | `true` |
| STAFF_JWT_SECRET, CUSTOMER_JWT_SECRET | yes | two different random 32+ character values |
| NODE_ENV | yes | `production` (turns on Secure cookies and the safety checks) |
| COOKIE_SAMESITE | optional | `lax` (keep) |
| FRONTEND_ORIGIN, APP_BASE_URL | yes | `https://www.YOURDOMAIN.com` |
| CRON_SECRET | yes | random string (the daily job sends it) |
| REPORT_TZ | optional | `+05:30` for India |
| PAYMENTS_MODE | yes | `phonepe` (`mock` is ignored in production) |
| PHONEPE_ENV, PHONEPE_CLIENT_ID, PHONEPE_CLIENT_SECRET, PHONEPE_CLIENT_VERSION, PHONEPE_WEBHOOK_USER, PHONEPE_WEBHOOK_PASS | with phonepe | from the PhonePe dashboard |
| SHIPPING_MODE | optional | `shiprocket` or `delhivery` (empty = off) |
| SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD | with shiprocket | an API user, not your login |
| DELHIVERY_ENV, DELHIVERY_TOKEN, DELHIVERY_PICKUP_NAME | with delhivery | from Delhivery |
| EMAIL_MODE | yes | `smtp` |
| SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM | with smtp | from your email provider |
| SMS_MODE | yes | `msg91` (needs the MSG91 values below) |
| MSG91_AUTH_KEY, MSG91_TEMPLATE_ID_OTP | with msg91 | from the MSG91 dashboard; `MSG91_OTP_VAR` if your variable is not `var1` |
| MSG91_TEMPLATE_ID_NOTIFY, MSG91_NOTIFY_VAR | optional | a one-variable template for general messages |
| WHATSAPP_MODE | no | leave `off` (no WhatsApp provider is built) |
| STORAGE_MODE, S3_BUCKET, S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_PUBLIC_URL | recommended | `s3` + bucket values |
| WHATSAPP_MODE, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TOKEN, WHATSAPP_TEMPLATE_NAME, WHATSAPP_TEMPLATE_LANG, WHATSAPP_API_VERSION | optional | WhatsApp Cloud API (`WHATSAPP_MODE=cloud`) |
| PUSH_MODE, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT | optional | browser notifications (`PUSH_MODE=webpush`) |
| COURIER_WEBHOOK_SECRET | recommended | random string for courier status pushes |
| S3_PRIVATE_BUCKET | optional | private bucket for supplier invoice files |
| TOTP_ENC_KEY | recommended | 64 hex characters (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Needed for staff two-factor sign-in. Back it up: if it is lost, every 2FA secret must be reset |
| DEMO_OTP, NOTIFY_MODE, PORT | no | leave unset / not needed on Vercel |
Never put these in the website folder or in git. `.env` is git-ignored.

## Backups and restore
- **Automatic:** switch on your provider's daily backups (and point-in-time recovery if offered). Check how long they keep them.
- **Your own copy:** `npm run backup` (needs the `mysqldump` tool) writes `backup-DATE.sql.gz`. Keep copies somewhere other than your computer. Do this weekly, and before any big change.
- **Restore** into an EMPTY database: `gunzip -c backup-2026XXXX.sql.gz | MYSQL_PWD='password' mysql -h HOST -P PORT -u USER DBNAME`
- **Practise once:** restore a backup into the throwaway database, run `SELECT COUNT(*) FROM orders;`, and confirm it matches. A backup you have never restored is only a hope.
- **Images:** turn on versioning in the storage bucket, or copy it occasionally.

## Updating the live site
1. Change code, run `npm test`. 2. If the update adds a migration, run `npm run migrate` against the real database FIRST (back up before). 3. Push to git: Vercel redeploys. 4. Check `/api/health` and one test order.

## First-run check
After filling `.env` (and again after each change) run `npm run doctor` in `meher-textile-backend`. It checks the packages, `.env` values, the database connection, whether the tables are up to date, whether the Super Admin exists, and lists what to settle before real customers.

## When something breaks
| Symptom | Look at |
|---|---|
| Login works but you are signed out again | the website and `/api` must be on the SAME domain (rewrite); `NODE_ENV=production` needs HTTPS |
| `/api/health` says false | DB_* values, `DB_SSL`, provider firewall / allowed addresses |
| Payment stays pending | PhonePe webhook URL and username/password; the order's "Check status"; Vercel function logs |
| Image upload fails | bucket CORS rule for `PUT`, `S3_*` values, `STORAGE_MODE=s3` |
| Emails missing | Orders > Settings > message log (Returns page > Message log): status `failed` shows the error |
Logs: Vercel project > Logs. They contain method, path, status and time only (no personal data).
