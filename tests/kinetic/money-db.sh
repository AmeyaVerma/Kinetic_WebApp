#!/usr/bin/env bash
# SQL 3640 to 3659, and what the packages need from each other (joined-db, 3730 to 3739), as the real people, allowed and refused, each switch on and off, on a LOCAL copy of the database that has these migrations. Everything rolls back.
# Usage: bash tests/kinetic/money-db.sh <database>   (never a live one: it reads only a local Postgres socket)
set -uo pipefail
db="${1:?give the name of a local copy}"; bad=0; here="$(cd "$(dirname "$0")" && pwd)"
for f in nv-profit-db ff-profit-db finance-nvocc-db owed-db unbilled-rates-db ff-soa-db customer-summary-db joined-db; do
  out=$(psql -h /var/run/postgresql -X -d "$db" -f "$here/$f.sql" 2>&1)
  echo "$f: $(grep -c '^PASS' <<<"$out") passed, $(grep -cE '^FAIL|ERROR' <<<"$out") failed"
  grep -E '^FAIL|ERROR' <<<"$out" && bad=1
done
exit $bad
