#!/usr/bin/env bash
# Every database file from 3600 on is read by a real Postgres on an empty throwaway database. The tables are not there, so most statements are refused; only faults of
# writing count (syntax errors, in the file or inside a function). Needs a local Postgres (PGHOST/PGUSER as usual). Run from the repo root:  bash tests/release/sql-syntax.sh
set -uo pipefail
case "${PGHOST:-/var/run/postgresql}" in /*|localhost|127.0.0.1|postgres) ;; *) echo "this runs only on a local Postgres"; exit 2;; esac
db="sql_syntax_test_$$"; bad=0; n=0
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres || exit 2
trap 'psql -qc "drop database if exists $db" postgres' EXIT
for f in supabase/migrations/36*.sql supabase/migrations/3[7-9]*.sql supabase/migrations/[4-9][0-9][0-9][0-9]_*.sql; do
  [ -e "$f" ] || continue; n=$((n+1))
  out=$(psql -X -q -d "$db" -v VERBOSITY=verbose -v ON_ERROR_STOP=0 -f "$f" 2>&1 | grep -E "ERROR:  (42601|22P02|42P13)" | sort -u)
  [ -n "$out" ] && { echo "FAIL $f"; echo "$out" | cut -c1-300 | head -5; bad=1; }
done
[ $bad = 0 ] && echo "sql: $n files read, no fault of writing"
exit $bad
