#!/usr/bin/env bash
# The customer portals, SQL 3800 to 3830, on throwaway copies of a LOCAL database that has every ERP file up to 3758 and none of ours (live schema, no live rows needed).
#  1. 3800 to 3804 alone, as RKS is released: proofs, a second run stops, no ERP code lost, the undos give back the same database.
#  2. All of it: the same, and kl-portal-db.sql as every role with the switch on, kl-portal-off.sql before 3830.
#    Both also run tests/portal/rks-on-erp-db.sql. What any function answers to any login: tests/portal/portal-answers-db.sh (5 minutes).
# "The same" is every function with its rights, policy, trigger, table, column and setting.
# Usage: PGHOST=<socket folder> [PGPORT=..] bash tests/kinetic/kl-portal-db.sh <database>   (never a live one: it takes a local socket only)
set -uo pipefail
from="${1:?give the name of a local copy}"; case "${PGHOST:-/var/run/postgresql}" in /*) ;; *) echo "PGHOST must be a local socket folder"; exit 1;; esac
export PGHOST="${PGHOST:-/var/run/postgresql}"
root="$(cd "$(dirname "$0")/../.." && pwd)"; m="$root/supabase/migrations"; db="kl_portal_test_$$"; bad=0; w="$(mktemp -d)"
trap 'psql -qXc "drop database if exists $db" -c "drop database if exists ${db}_race" postgres 2>/dev/null; rm -rf "$w"' EXIT
fail() { echo "FAIL $*"; bad=1; }
file() { ls "$m/$1"_*.sql | grep -vE '_(undo|proof)\.sql$'; }
run() { psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f "$1" 2>&1 | grep -A3 'ERROR' && fail "$(basename "$1")"; }
fresh() { psql -qXc "drop database if exists $db" postgres 2>/dev/null; psql -qXc "create database $db template $from" postgres || exit 1; }
state() { psql -qXAt -d "$db" -c "select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), (select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind <> 'a' order by 1" \
  -c "select schemaname, tablename, policyname, cmd, roles, qual, with_check from pg_policies order by 1, 2, 3" -c "select tgrelid::regclass::text, pg_get_triggerdef(oid), tgenabled from pg_trigger where not tgisinternal order by 1, 2" \
  -c "select c.oid::regclass::text, c.relrowsecurity, (select string_agg(x::text, ',' order by x::text) from unnest(c.relacl) x), (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ',' order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'i') order by 1" \
  -c "select tenant_id, key, value, updated_by from kl_settings order by 1, 2" -c "select migration, signature from _functions_before order by 1, 2"; }
# runs the files in order with their proofs, then each once more: it must stop; the test in the middle; the undos in reverse
round() {
  local name="$1" files="$2" n again; shift 2
  fresh; state > "$w/before"
  for n in $files; do
    if [ "$n" = 3830 ]; then psql -X -v ON_ERROR_STOP=1 -d "$db" -f "$root/tests/kinetic/kl-portal-off.sql" > "$w/off" 2>&1; grep -E '^(PASS|FAIL)|ERROR' "$w/off"; grep -qE '^FAIL|ERROR' "$w/off" && bad=1
      for x in 3804 3821 3822 3823 3824; do
        again="$({ echo "update _functions_before set signature = '(hidden)' where migration = $x and signature = '(done)';"; cat "$(file 3830)"; } | psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f - 2>&1)"
        grep -q "run these files first: $x\." <<<"$again" && echo "PASS 3830 stops when $x is missing" || fail "3830 without $x"
      done
    fi
    run "$(file "$n")"; psql -qXAt -d "$db" -f "$m/../proofs/${n}_proof.sql" 2>&1 | grep -v '|ok$' && fail "${n}_proof.sql"
  done
  state > "$w/after"
  for n in $files; do again="$(psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f "$(file "$n")" 2>&1)"; grep -q "$n has already been run" <<<"$again" || fail "$name: a second run of $n does not stop"; done
  cmp -s "$w/after" <(state) && echo "PASS $name: a second run of each file stops and changes nothing" || fail "$name: a second run changes something"
  node "$root/tests/portal/erp-code-kept.mjs" "$from" "$db" || bad=1
  "$@"
  for n in $(tr ' ' '\n' <<<"$files" | tac); do run "$m/${n}_undo.sql"; done
  state > "$w/undone"; cmp -s "$w/before" "$w/undone" && echo "PASS $name: the undos leave the database as it was" || { fail "$name: the undos leave a difference"; diff "$w/before" "$w/undone" | head -20 | cut -c1-300; }
}
roles() {
  psql -X -d "$db" -f "$root/tests/kinetic/kl-portal-db.sql" > "$w/out" 2>&1
  echo "$(grep -c '^PASS' "$w/out") passed, $(grep -cE '^FAIL|ERROR' "$w/out") failed"; grep -E '^FAIL|ERROR' "$w/out" && bad=1; grep -q 'kl-portal-db ok' "$w/out" || fail "the test stopped early"
}
rks() {
  psql -X -d "$db" -f "$root/tests/portal/rks-on-erp-db.sql" > "$w/rks" 2>&1
  echo "RKS on the ERP: $(grep -c '^PASS' "$w/rks") passed, $(grep -cE '^FAIL|ERROR' "$w/rks") failed"; grep -E '^FAIL|ERROR' "$w/rks" && bad=1; grep -q 'rks-on-erp ok' "$w/rks" || fail "the RKS test stopped early"
}
# two people at the same moment, in two sessions: the people and bookings of kl-portal-db.sql, saved this time
race() {
  local d="${db}_race" me one two
  psql -qXc "create database $d template $db" postgres || return
  { sed '/^\\echo == who sees which booking/,$d' "$root/tests/kinetic/kl-portal-db.sql"; echo "select pg_temp.up('d1', 'exp'); select pg_temp.t('docs', 'the draft', pg_temp.send('d1', 'exp', 'HBL_DRAFT', 'l_exp')); create table public.race as select * from t; commit;"; } | psql -X -d "$d" > "$w/race" 2>&1
  grep -q '^PASS docs: the draft' "$w/race" || { fail "two at once: no draft to try it on"; tail -3 "$w/race"; }
  me() { echo "select set_config('request.jwt.claims', json_build_object('sub', (select id from race where k = '$1'), 'role', 'authenticated')::text, false) \\g /dev/null
set role authenticated;"; }
  id() { psql -qXAtd "$d" -c "select id from race where k = '$1'"; }
  one="begin; set local session_replication_role = replica; update bls set status = 'Issued' where id = '$(id l_exp)'; select pg_sleep(3); commit;"
  { echo "$one" | psql -qX -d "$d" > /dev/null 2>&1 & sleep 1; { me aadm; echo "select rks_portal_decide_hbl_draft('$(id d1)', false, 'please change the consignee');"; } | psql -qX -d "$d" > "$w/two" 2>&1; wait; }
  grep -q 'The BL is issued' "$w/two" && echo "PASS two at once: a correction while the BL is being issued is refused" || { fail "two at once: a correction while the BL is being issued"; cat "$w/two"; }
  psql -qXd "$d" -c "begin; set local session_replication_role = replica; update bls set status = 'Draft' where id = '$(id l_exp)'; update kl_portal_docs set status = 'Approved' where id = '$(id d1)'; commit"
  { { me aadm; echo "begin; select rks_portal_decide_hbl_draft('$(id d1)', false, 'please change the consignee'); select pg_sleep(3); commit;"; } | psql -qX -d "$d" > /dev/null 2>&1 & sleep 1; { me admin; echo "update bls set status = 'Issued', bl_type = 'Draft' where id = '$(id l_exp)';"; } | psql -qX -d "$d" > "$w/two" 2>&1; wait; }
  { grep -q 'has not approved the draft yet' "$w/two" && [ "$(psql -qXAtd "$d" -c "select l.status || d.status from bls l, kl_portal_docs d where l.id = '$(id l_exp)' and d.id = '$(id d1)'")" = DraftCorrection ]; } && echo "PASS two at once: issuing while the customer asks for a correction is refused" || { fail "two at once: issuing during a correction"; cat "$w/two"; }
  psql -qXc "drop database $d" postgres
}
both() { rks; roles; race; }
round 'RKS alone' '3800 3801 3802 3803 3804' rks
round 'all' '3800 3801 3802 3803 3804 3810 3811 3812 3820 3821 3822 3823 3824 3830' both
exit $bad
