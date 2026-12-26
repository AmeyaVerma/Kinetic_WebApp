#!/usr/bin/env bash
# The Kinetic agent portal, SQL 3840 to 3850, on throwaway copies of a LOCAL database that has every file up to 3830 (live schema, no live rows needed).
#  1. Each file with its proof; 3850 stops when one before it is missing; a second run of each stops and changes nothing; no ERP code is lost.
#  2. kl-agent-a-db.sql (logins, containers, gate moves) and kl-agent-b-db.sql (TDR, SOA, release, freight collected, requests) as every login, and the customer portal's kl-portal-db.sql once more.
#  3. Two people at the same moment. 4. The undos in reverse leave the database as it was.
# "As it was" is every function with its rights, policy, trigger, table, column, constraint and setting.
# Usage: PGHOST=<socket folder> [PGPORT=..] bash tests/kinetic/kl-agent-db.sh <database>   (never a live one: it takes a local socket only)
set -uo pipefail
from="${1:?give the name of a local copy}"; case "${PGHOST:-/var/run/postgresql}" in /*) ;; *) echo "PGHOST must be a local socket folder"; exit 1;; esac
export PGHOST="${PGHOST:-/var/run/postgresql}"; export PGTZ="${PGTZ:-Asia/Kolkata}" # the test dates count in India time, as the ERP does
root="$(cd "$(dirname "$0")/../.." && pwd)"; m="$root/supabase/migrations"; db="kl_agent_test_$$"; bad=0; w="$(mktemp -d)"; files='3840 3841 3842 3843 3844 3850'
trap 'psql -qXc "drop database if exists $db" -c "drop database if exists ${db}_race" postgres 2>/dev/null; rm -rf "$w"' EXIT
fail() { echo "FAIL $*"; bad=1; }
file() { ls "$m/$1"_*.sql | grep -vE '_(undo|proof)\.sql$'; }
run() { psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f "$1" 2>&1 | grep -A3 'ERROR' && fail "$(basename "$1")"; }
state() { psql -qXAt -d "$db" -c "select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), (select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind <> 'a' order by 1" \
  -c "select schemaname, tablename, policyname, permissive, cmd, roles, qual, with_check from pg_policies order by 1, 2, 3" -c "select tgrelid::regclass::text, pg_get_triggerdef(oid), tgenabled from pg_trigger where not tgisinternal order by 1, 2" \
  -c "select c.oid::regclass::text, c.relrowsecurity, (select string_agg(x::text, ',' order by x::text) from unnest(c.relacl) x), (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || a.attnotnull, ',' order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'i') order by 1" \
  -c "select conrelid::regclass::text, conname, pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2" -c "select tenant_id, key, value, updated_by from kl_settings order by 1, 2" -c "select migration, signature from _functions_before order by 1, 2"; }
sql() { # one test file, on the copy; a second argument: lines that say how it was before these files
  psql -X -d "$db" -f "$root/tests/kinetic/$1.sql" 2>&1 | grep -vE "${2:-^$}" > "$w/out"
  echo "$1: $(grep -cE '(^|\|)PASS' "$w/out") passed, $(grep -cE '(^|\|)FAIL|ERROR: ' "$w/out") failed"; grep -E '(^|\|)FAIL|ERROR: ' "$w/out" && bad=1; grep -q "$1 ok" "$w/out" || fail "$1 stopped early"
}
# two people at the same moment, in two sessions: the people and bookings of kl-agent-b-db.sql, saved this time
race() {
  local d="${db}_race" id
  psql -qXc "create database $d template $db" postgres || return
  { sed '/^\\echo == which bookings, in which words/,$d' "$root/tests/kinetic/kl-agent-b-db.sql"; sed -n '/^create function pg_temp.sp(/p; /^create function pg_temp.soa(/p; /^create function pg_temp.call(/p; /^create function pg_temp.tdr(/,/ end \$\$;$/p' "$root/tests/kinetic/kl-agent-b-db.sql"
    grep -F "'{local}', pg_temp.g('a1')" "$root/tests/kinetic/kl-agent-b-db.sql"; grep -m1 -F "pg_temp.g('a2'), 'made up'" "$root/tests/kinetic/kl-agent-b-db.sql"
    echo "select pg_temp.up(pg_temp.sp(x)) from unnest(array['s1', 's2']) x; select pg_temp.pg(), pg_temp.me('aacc'); select kl_agent_soa_send(pg_temp.g('s1'), current_date, pg_temp.sp('s1'), 'a.pdf', null); select pg_temp.pg();
      create table public.race as select * from t; create table public.race_q as select 'tdr1' k, pg_temp.tdr('t1', 'A', '{l_a1,l_a2x}') q union all select 'tdr2', pg_temp.tdr('t2', 'A', '{l_a1,l_a2x}') union all select 'soa', pg_temp.soa('s2', current_date) union all select 'yes', format('select kl_agent_soa_decide(%L, true)', pg_temp.g('s1'));
      insert into race select * from t where k not in (select k from race); commit;"; } | psql -X -d "$d" > "$w/race" 2>&1
  grep -q 'ERROR' "$w/race" && { fail "two at once: no case to try"; grep ERROR "$w/race" | head -3; }
  me() { echo "select set_config('request.jwt.claims', json_build_object('sub', (select id from race where k = '$1'), 'role', 'authenticated')::text, false) \\g /dev/null
set role authenticated;"; }
  q() { psql -qXAtd "$d" -c "select q from race_q where k = '$1'"; }
  two() { # login, call, login, call: the first holds its transaction open for two seconds
    { { me "$1"; echo "begin; $2; select pg_sleep(2); commit;"; } | psql -qXAt -d "$d" > "$w/one" 2>&1 & sleep 1; { me "$3"; echo "$4;"; } | psql -qXAt -d "$d" > "$w/two" 2>&1; wait; }; }
  two docs "$(q tdr1)" docs "$(q tdr2)"
  [ "$(psql -qXAtd "$d" -c "select string_agg(version || case when replaced_at is null then ' live' else ' old' end, ', ' order by version) from kl_tdrs")" = '1 old, 2 live' ] && echo "PASS two at once: two people send the same TDR, the second is version 2" || { fail "two at once: the same TDR"; cat "$w/one" "$w/two"; }
  two admin "$(q yes)" aacc "$(q soa)"
  grep -q 'is final' "$w/two" && echo "PASS two at once: a new SOA file while an Admin approves the old one is refused" || { fail "two at once: SOA"; cat "$w/one" "$w/two"; }
  id="select kl_agent_collect('ZG-A1', 100, 'USD', current_date)"; two aops "$id" docs "select kl_agent_collected((select id from race where k = 'a1'), null, current_date)"
  grep -q 'already marked' "$w/two" && [ "$(psql -qXAtd "$d" -c "select count(*) from kl_agent_collections where undone_at is null")" = 1 ] && echo "PASS two at once: the agent and staff mark the same freight, it counts once" || { fail "two at once: freight"; cat "$w/one" "$w/two"; }
  psql -qXc "drop database $d" postgres
}
psql -qXc "create database $db template $from" postgres || exit 1
state > "$w/before"
for n in $files; do
  if [ "$n" = 3850 ]; then for x in 3840 3841 3842 3843 3844; do
    again="$({ echo "update _functions_before set signature = '(hidden)' where migration = $x and signature = '(done)';"; cat "$(file 3850)"; } | psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f - 2>&1)"
    grep -q "run these files first: $x\." <<<"$again" && echo "PASS 3850 stops when $x is missing" || fail "3850 without $x"
  done; fi
  run "$(file "$n")"; psql -qXAt -d "$db" -f "$m/../proofs/${n}_proof.sql" 2>&1 | grep -v '|ok$' && fail "${n}_proof.sql"
done
state > "$w/after"
for n in $files; do again="$(psql -qX -v ON_ERROR_STOP=1 -1 -d "$db" -f "$(file "$n")" 2>&1)"; grep -q "$n has already been run" <<<"$again" || fail "a second run of $n does not stop"; done
cmp -s "$w/after" <(state) && echo "PASS a second run of each file stops and changes nothing" || fail "a second run changes something"
# replaced on purpose, all of them about agent logins: 3840 and 3841 who the agent is, View as, activity, old lists and the old move form; 3843 the statement pages; 3840 the messages of an agent whose agreement ended. (release_blocked_reason: the script reads it wrongly when 3802 is there already; no file here changes it.)
mine='portal_agent_id|portal_can_see_booking|release_blocked_reason|portal_view_as_start|_portal_view_as|portal_log|portal_temp_password_mark|decide_login_request|tg_portal_booking_document|kl_agent_my_bookings|kl_agent_boxes_at_my_port|kl_agent_report_gate_move'
mine="$mine|kl_agent_statements|kl_agent_statement_lines|kl_agent_answer_line|kl_agent_dispute_note|kl_agent_confirm_statement|kl_settlement_agent_answer|kl_settlement_balance|kl_portal_request_allowed|portal_thread_folder_mine|portal_owns_thread|portal_new_thread"
kept="$(node "$root/tests/portal/erp-code-kept.mjs" "$from" "$db" 2>&1 | grep -vE "^FAIL ($mine)\(")"
grep -q 'changed functions keep the code' <<<"$kept" || fail "erp-code-kept.mjs did not finish"
if grep -vE 'changed functions keep the code' <<<"$kept" | grep .; then bad=1; else echo "PASS no ERP code is lost beside the agent functions"; fi
sql kl-agent-a-db; sql kl-agent-b-db; sql kl-portal-db '^FAIL (agt: |docs: an agent login, as before)'; race
for n in $(tr ' ' '\n' <<<"$files" | tac); do run "$m/${n}_undo.sql"; done
state > "$w/undone"; cmp -s "$w/before" "$w/undone" && echo "PASS the undos leave the database as it was" || { fail "the undos leave a difference"; diff "$w/before" "$w/undone" | head -20 | cut -c1-300; }
exit $bad
