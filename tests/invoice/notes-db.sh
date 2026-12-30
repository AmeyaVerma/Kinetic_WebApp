#!/usr/bin/env bash
# SQL 4031 (credit and debit notes follow their invoice). bash tests/invoice/notes-db.sh <name of a LOCAL copy of the database>. Changes nothing: all of it is rolled back.
set -euo pipefail
export PGHOST=${PGHOST:-/var/run/postgresql} PGUSER=${PGUSER:-postgres}
case "$PGHOST" in /*|localhost|127.*) ;; *) echo "local databases only"; exit 1;; esac
has=$(psql -XAtqd "${1:?a local copy}" -c "select count(*) from public._functions_before where migration = 4031")
f=$(mktemp); trap 'rm -f "$f"' EXIT
{ [ "$has" = 0 ] && sed 's/^begin;$/begin;\n\\i supabase\/migrations\/4031_note_follows_invoice.sql/' tests/invoice/notes-db.sql || cat tests/invoice/notes-db.sql; } > "$f"
out=$(psql -X -q -At -d "$1" -f "$f" 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -E "PASS|FAIL|ERROR|ok$"
echo "$out" | grep -q "notes-db ok"
