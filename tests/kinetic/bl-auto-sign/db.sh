#!/usr/bin/env bash
# Our signature on an approved Kinetic House BL (3720, 3721): the database's rules as real people, on a COPY of the database that has them. Everything is rolled back.
# Run from the repo root: tests/kinetic/bl-auto-sign/db.sh <database>
set -euo pipefail
out=$(psql -h /var/run/postgresql -X -v ON_ERROR_STOP=1 -d "${1:?database name}" -f tests/kinetic/bl-auto-sign/db.sql 2>&1) || { echo "$out" | grep -v "^ *$" | tail -5; exit 1; }
echo "$out" | grep -E "FAIL|passed"
echo "$out" | grep -q "passed"
