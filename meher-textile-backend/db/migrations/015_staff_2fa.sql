-- 015: optional two-factor sign-in (authenticator app codes) for staff.
-- totp_secret is stored ENCRYPTED (AES-256-GCM with the server's TOTP_ENC_KEY), so a leaked database alone cannot generate codes.
-- totp_last_step blocks re-using a code that was already accepted. recovery_codes holds HASHES of one-time backup codes.
ALTER TABLE users ADD COLUMN totp_secret VARCHAR(200) NULL, ADD COLUMN totp_enabled TINYINT(1) NOT NULL DEFAULT 0, ADD COLUMN totp_last_step BIGINT NULL, ADD COLUMN recovery_codes JSON NULL;
