#!/usr/bin/env bash
# The Kinetic booking pages (3680 to 3699) on a LOCAL copy that has every migration: KL_COPY=<database> npm run test:kl-booking, or bash tests/kinetic/booking-db.sh <database>. Everything is rolled back.
set -euo pipefail
db="${1:-${KL_COPY:?name the local copy, for example KL_COPY=r2_booking}}"
out=$(psql -h "${PGHOST:-/var/run/postgresql}" -X -d "$db" -f "$(dirname "$0")/booking-db.sql" 2>&1) || { echo "$out" | tail -5; exit 1; }
if echo "$out" | grep -qE '^FAIL|ERROR'; then echo "$out" | grep -E '^FAIL|ERROR'; exit 1; fi
echo "kinetic booking: $(echo "$out" | grep -c '^PASS') checks passed"
