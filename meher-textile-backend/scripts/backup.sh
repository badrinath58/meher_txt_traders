#!/bin/sh
# Makes a compressed copy of the WHOLE database. Needs the "mysqldump" tool (installed with the MySQL client).
# Reads DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_SSL from .env (or from variables you export yourself).
# If your password contains spaces or special characters, export the variables by hand instead of using .env.
set -e
if [ -f .env ]; then export $(grep -E '^(DB_HOST|DB_PORT|DB_USER|DB_PASSWORD|DB_NAME|DB_SSL)=' .env | sed 's/[[:space:]]*#.*//' | xargs); fi
SSL=""; [ "$DB_SSL" = "true" ] && SSL="--ssl-mode=REQUIRED"            # not available in MariaDB's mysqldump: remove it there
OUT="backup-$(date +%Y%m%d-%H%M%S).sql.gz"
MYSQL_PWD="$DB_PASSWORD" mysqldump -h "$DB_HOST" -P "${DB_PORT:-3306}" -u "$DB_USER" $SSL --single-transaction --routines --triggers --no-tablespaces "$DB_NAME" | gzip > "$OUT"
echo "Saved $OUT  (keep copies somewhere OTHER than this computer, and test a restore once)"
