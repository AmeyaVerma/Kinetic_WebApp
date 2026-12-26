#!/usr/bin/env bash
# SQL 3520 to 3526 as the real people, allowed and refused, on a LOCAL copy of the database that already has these migrations. Everything rolls back.
# joined-db.sql (3603) runs with them.
# Usage: bash tests/kinetic/release-rule-db.sh <database>   (never a live one: it reads only a local Postgres socket)
set -uo pipefail
db="${1:?give the name of a local copy}"; bad=0; here="$(cd "$(dirname "$0")" && pwd)/release-rule-db"
for f in house-bl nvocc freight-and-proforma gaps ../joined-db; do
  out=$(psql -h /var/run/postgresql -X -d "$db" -f "$here/$f.sql" 2>&1)
  echo "$f: $(grep -c '^PASS' <<<"$out") passed, $(grep -cE '^FAIL|ERROR' <<<"$out") failed"
  grep -E '^FAIL|ERROR' <<<"$out" && bad=1
done
exit $bad
