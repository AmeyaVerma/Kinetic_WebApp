#!/usr/bin/env bash
# One working day of RKS from start to end, as the real people, on a throwaway copy of a LOCAL database: an import, an export and an ICD booking, then the month's SOA.
# Every step that must be refused is tried too, and what the person reads is checked. Then the same normal steps by a Kinetic staff user; with a second database
# (live as it was before) the two Kinetic runs must read the same, word for word.
#   tests/flow/rks-day.sh <database> [<database to compare Kinetic with>]
# The database is copied first and never changed. It must be a local copy: nothing here talks to the live one.
set -euo pipefail
cd "$(dirname "$0")"
src=${1:?give the name of a local database}; old=${2:-}
export PGHOST=${PGHOST:-/var/run/postgresql} PGOPTIONS="-c client_min_messages=warning -c search_path=public,extensions"
tmp=$(mktemp -d); made=()
trap 'for d in "${made[@]}"; do dropdb --if-exists "$d"; done; rm -rf "$tmp"' EXIT
run() { # <template> <copy> <file> <out>
  if ! psql -Atqc "select 1 from pg_database where datname = '$2'" postgres | grep -q 1; then createdb -T "$1" "$2"; made+=("$2"); fi
  psql -v ON_ERROR_STOP=1 -X -q -A -t -d "$2" -f people.sql -f "$3" >"$4" 2>&1 || { cat "$4"; echo "The script itself stopped in $3"; exit 1; }
}
run "$src" "flow_new_$$" rks-day.sql "$tmp/rks"
run "$src" "flow_new_$$" kinetic-day.sql "$tmp/kin"
# the HBL draft, for each company that has the portal rules on (SQL 3800 to 3830)
: > "$tmp/hbl"; made+=("flow_hbl_$$")
if [ "$(psql -Atqc "select to_regprocedure('public._portal_hbl_wait(uuid)') is not null" "$src")" = t ]; then
  createdb -T "$src" "flow_hbl_$$"
  on=$(psql -Atqc "select case when to_regprocedure('public._portal_rules_on(uuid)') is null then 'is_rks_tenant' else '_portal_rules_on' end" "$src")
  for co in $(psql -Atqc "select split_part(name, ' ', 1) from public.tenants where public.$on(id) order by 1" "$src"); do
    psql -v ON_ERROR_STOP=1 -v co="$co" -X -q -A -t -d "flow_hbl_$$" -f people.sql -f hbl-draft.sql >>"$tmp/hbl" 2>&1 || { cat "$tmp/hbl"; echo "The script itself stopped in hbl-draft.sql"; exit 1; }
  done
fi
bad=0
[ -n "${QUIET:-}" ] || cat "$tmp/rks" "$tmp/kin" "$tmp/hbl"
if grep -h '^FAIL' "$tmp/rks" "$tmp/kin" "$tmp/hbl"; then bad=1; fi
echo "RKS: $(grep -c '^ok' "$tmp/rks") steps right. Kinetic: $(grep -c '^ok' "$tmp/kin") steps right. HBL draft: $(grep -c '^ok' "$tmp/hbl") steps right."
if [ -n "$old" ]; then
  run "$old" "flow_old_$$" kinetic-day.sql "$tmp/kin_old"
  if diff "$tmp/kin_old" "$tmp/kin"; then echo "Kinetic: the same as $old."; else echo "FAIL Kinetic is not the same as $old (above: < $old, > $src)"; bad=1; fi
fi
exit $bad
