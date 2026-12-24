#!/usr/bin/env bash
# SQL 3311 and 3320 to 3323 against a throwaway database on a local Postgres. Run from the repo root.
# The parts that patch live functions (do $x$ ... end $x$;) are left out here: those need the live bodies and are dry-run on the live database.
set -euo pipefail
db="booking_rules_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
out=$(cat supabase/migrations/3311_credit_note_do_yes.sql supabase/migrations/3320_booking_protected_fields.sql supabase/migrations/3321_do_release_block.sql supabase/migrations/3322_close_bookings.sql supabase/migrations/3323_date_checks.sql \
  | awk '/^do \$x\$/ {skip=1} !skip {print} /^end \$x\$;/ {skip=0}' | psql -v ON_ERROR_STOP=1 -q -X -A -t -d "$db" -f tests/booking/rules-db.sql 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -E "FAIL|ERROR" && exit 1
echo "$out" | grep -c "PASS"
echo "$out" | grep "rules-db ok"
