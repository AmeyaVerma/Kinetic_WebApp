#!/usr/bin/env bash
# The rules of payments, invoices and papers (SQL 3660 to 3679) as the real people, allowed and refused, on a LOCAL copy that has these migrations. Everything rolls back.
# Usage: bash tests/payments/db.sh <database> [name of one file]   (never a live one: it reads only a local Postgres socket)
set -uo pipefail
db="${1:?give the name of a local copy}"; bad=0; here="$(cd "$(dirname "$0")" && pwd)"
for f in "$here"/d*.sql; do
  n=$(basename "$f" .sql); [ -n "${2:-}" ] && [ "$2" != "$n" ] && continue
  out=$(cd "$here" && psql -h /var/run/postgresql -X -d "$db" -f "$f" 2>&1)
  echo "$n: $(grep -c 'PASS ' <<<"$out") passed, $(grep -cE 'FAIL|ERROR' <<<"$out") failed"
  grep -E 'FAIL|ERROR' <<<"$out" && bad=1
  [ -n "${2:-}" ] && echo "$out" | sed 's/^psql:[^ ]* NOTICE: *//'
done
exit $bad
