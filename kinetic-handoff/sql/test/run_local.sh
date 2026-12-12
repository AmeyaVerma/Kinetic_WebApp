#!/usr/bin/env bash
# Dry-run the Kinetic SQL drafts on a throwaway local Postgres 16 database.
# Usage: PGHOST=/tmp PGPORT=5544 PGUSER=postgres ./run_local.sh
# Never point this at Supabase: test/00 creates fake auth and test users.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=kinetic_drafts_test
dropdb --if-exists "$DB"
createdb "$DB"
run() { echo "== $1"; PGOPTIONS="-c search_path=public,extensions -c test.uid=00000000-0000-0000-0000-00000000000a" \
        psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1"; }
run test/00_stub_existing_schema.sql
for f in 001_*.sql 002_*.sql 003_*.sql 004_*.sql 005_*.sql 006_*.sql 007_*.sql 008_*.sql; do run "$f"; done
run 009_container_status_backfill.sql   # preview only
run 010_sample_data_local_only.sql
echo "== second run of 001-008 (must be safe to re-run)"
for f in 001_*.sql 002_*.sql 003_*.sql 004_*.sql 005_*.sql 006_*.sql 007_*.sql 008_*.sql; do run "$f" >/dev/null; done
PGOPTIONS="-c search_path=public,extensions" psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" -f test/99_smoke_tests.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /PASSED/p; /ERROR/p"
