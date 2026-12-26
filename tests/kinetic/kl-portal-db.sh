#!/usr/bin/env bash
# The Kinetic customer portal, SQL 3700 to 3720, on a throwaway copy of a LOCAL database that already has the migrations up to 3620 (live schema, no live rows needed).
# Runs the files in order, their proofs, kl-portal-db.sql as every role, then the undos in reverse, and checks that every function, policy, trigger and switch is as before.
# Usage: PGHOST=<socket folder> [PGPORT=..] bash tests/kinetic/kl-portal-db.sh <database>   (never a live one: it takes a local socket only)
set -uo pipefail
from="${1:?give the name of a local copy}"; case "${PGHOST:-/var/run/postgresql}" in /*) ;; *) echo "PGHOST must be a local socket folder"; exit 1;; esac
export PGHOST="${PGHOST:-/var/run/postgresql}"
root="$(cd "$(dirname "$0")/../.." && pwd)"; m="$root/supabase/migrations"; db="kl_portal_test_$$"; bad=0
psql -qXc "create database $db template $from" postgres || exit 1
trap 'psql -qXc "drop database if exists $db" postgres' EXIT
run() { psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f "$1" 2>&1 | grep -A3 'ERROR' && { echo "FAIL $(basename "$1")"; bad=1; }; }
file() { ls "$m/$1"_*.sql | grep -vE '_(undo|proof)\.sql$'; }
state() { psql -qXAt -d "$db" -c "select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), (select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind <> 'a' order by 1" \
  -c "select tablename, policyname, qual, with_check from pg_policies order by 1, 2" -c "select tgrelid::regclass::text, tgname from pg_trigger where not tgisinternal order by 1, 2" -c "select key, value from kl_settings order by 1" -c "select migration, signature from _functions_before order by 1, 2"; }
before="$(state)"
all="3700 3701 3702 3710 3711 3712 3713 3714 3720"
for n in $all; do
  if [ "$n" = 3720 ]; then # with the switch still off nobody at Kinetic sees or waits for anything new
    off="$(psql -qXAt -d "$db" -c "select count(*) from tenants t where t.company_kind = 'kinetic' and _kl_portal_on(t.id)")"; [ "$off" = 0 ] && echo "PASS the switch is off until 3720" || { echo "FAIL the switch is on before 3720"; bad=1; }
  fi
  run "$(file "$n")"; psql -qXAt -d "$db" -f "$m/${n}_proof.sql" | grep -v '|ok$' && { echo "FAIL ${n}_proof.sql"; bad=1; }
done
again="$(psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f "$(file 3713)" 2>&1)"
grep -q '3713 has already been run' <<<"$again" && echo "PASS a second run stops" || { echo "FAIL a second run does not stop"; bad=1; }
out="$(psql -X -d "$db" -f "$root/tests/kinetic/kl-portal-db.sql" 2>&1)"
echo "$(grep -c '^PASS' <<<"$out") passed, $(grep -cE '^FAIL|ERROR' <<<"$out") failed"; grep -E '^FAIL|ERROR' <<<"$out" && bad=1; grep -q 'kl-portal-db ok' <<<"$out" || { echo "FAIL the test stopped early"; bad=1; }
for n in $(tr ' ' '\n' <<<"$all" | tac); do run "$m/${n}_undo.sql"; done
diff <(echo "$before") <(state) >/dev/null && echo "PASS the undos leave the database as it was" || { echo "FAIL the undos leave a difference"; diff <(echo "$before") <(state) | head -20; bad=1; }
exit $bad
