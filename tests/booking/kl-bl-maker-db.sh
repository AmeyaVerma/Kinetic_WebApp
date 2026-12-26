#!/usr/bin/env bash
# The Kinetic BL maker's rules (3500-3503) as real people, on a COPY of the database that has them. Everything is rolled back.
# Run from the repo root: tests/booking/kl-bl-maker-db.sh <database>
set -euo pipefail
out=$(psql -h /var/run/postgresql -X -v ON_ERROR_STOP=1 -d "${1:?database name}" -f tests/booking/kl-bl-maker-db.sql 2>&1) || { echo "$out" | tail -5; exit 1; }
echo "$out" | grep -E "FAIL|passed"
echo "$out" | grep -q "passed"
