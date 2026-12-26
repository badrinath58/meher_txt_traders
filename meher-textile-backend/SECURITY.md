# Security checklist (maps your brief, section 18, to the code)

| Requirement | Where it is done | Notes |
|---|---|---|
| Secure password hashing | `bcryptjs`, cost 12 (`routes/auth.js`, `routes/admin.js`) | Passwords are never stored or logged in plain text |
| OTP expiry and rate limiting | `routes/auth.js` | Codes stored hashed, 10 minutes, 5 tries, 1 per minute, plus a per-address limiter |
| Account lockout | `failLogin` in `routes/auth.js` | 5 wrong passwords lock the account for 15 minutes; same message either way. A determined attacker could lock a victim out; the Super Admin should use a long, unique password |
| Staff two-factor sign-in (optional, recommended for the Super Admin) | `src/totp.js`, `routes/auth.js` | Authenticator-app codes (RFC 6238, checked against the official test values). The shared secret is stored encrypted (AES-256-GCM, key `TOTP_ENC_KEY`); a code works once; wrong codes count toward the lockout; 8 one-time recovery codes (stored hashed); turning it off needs password + code; the Super Admin can reset a manager's |
| Role-based access | `src/auth.js`, `src/authz.js` | Checked on the server for every request; staff are re-read from the database each time, so deactivation is instant |
| Exactly one Super Admin | unique `super_flag` column | The database itself refuses a second one |
| Secure session / tokens | HTTP-only, Secure, SameSite cookies; separate secrets for staff and customers | Tokens are never visible to page scripts |
| Server-side validation | every route validates its input; shared checks in `src/validate.js` | The browser is never trusted for prices, totals or stock |
| SQL injection | all queries use `?` parameters; the few dynamic pieces come from fixed whitelists (`reportutil.groupExpr`, column names chosen by code) | Tested: an injection attempt in `group` falls back to day |
| CSRF | SameSite cookie + required `X-MT-CSRF` header on every POST/PATCH/DELETE | Webhooks are exempt but protected by a secret |
| XSS | every value placed into a page goes through `esc()`; invoices escape their data; strict Content-Security-Policy in the website `vercel.json` | |
| API rate limiting | general limit on `/api`, stricter on sign-in routes | |
| Secure file upload | only JPG/PNG/WebP up to 5 MB, random file names, signed one-use upload links, customers limited to a `returns/` folder | Files go straight to your storage bucket, never through the server |
| CSV export safety | `reportutil.toCsv` | Cells that start with `=`, `+`, `-` or `@` are neutralised so a spreadsheet will not run them |
| Supplier invoice files | `src/storage.js` (private bucket) | Never public: staff get a 5-minute signed link each time; file types and size checked |
| Gift voucher codes | `routes/me.js` | Balance check limited to 10 tries per 15 minutes; codes are random; vouchers can be switched off |
| Courier webhook | `routes/webhooks.js` | Secret header compared in constant time; the body is never trusted (we ask the courier) |
| Audit logs | `src/audit.js`, viewer in Reports > Audit log (Super Admin) | Logins, product/price changes, stock changes, payments, refunds, exports, deletions. Never contains passwords or tokens |
| Logging without secrets | request log in `server.js` | Method, path, status, time only |
| Environment variables | `.env` is git-ignored; `.env.example` lists every name | Never put real values in the website files |
| Payment verification | `src/payments/settle.js` | Server asks PhonePe; amount must match; webhook secret checked |
| Customers cannot see each other's data | every `/api/me` query filters by the signed-in customer | |
| Employee salary information | hidden unless `payroll.manage`; finance reports Super Admin only | |
| HTTPS | provided by Vercel; `Strict-Transport-Security` header set | |
| Database backups | managed MySQL provider's automatic backups + manual dump instructions (Phase 10 guide) | Test a restore once before going live |

## Known gaps (be honest in your viva)
- Automated tests cover the rules (money, stock, permissions logic, validation). Full end-to-end tests against a real database are planned for Phase 10.
- PhonePe, Shiprocket and Delhivery integrations were written from documentation and still need sandbox/staging testing.
- Two-factor sign-in is optional, not forced: turn it on for the Super Admin at least (the Settings panel warns while it is off). If the Super Admin loses BOTH the phone and the recovery codes, the secret must be cleared directly in the database. Browser push and a WhatsApp provider are not built; SMS (MSG91) is untested.
- Run `npm audit` before launch and update packages.
