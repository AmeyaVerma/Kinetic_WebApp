#!/usr/bin/env bash
# scripts/release-sql.mjs on a database made for this run: order, md5, "run before", stop at the first error, undo only for a person at the keyboard.
set -uo pipefail
export PGHOST="${PGHOST:-/var/run/postgresql}"; d="release_sql_$$"; w="$(mktemp -d)"; bad=0; cd "$(dirname "$0")/../.."
createdb "$d" || exit 1; trap 'dropdb --if-exists --force "$d"; rm -rf "$w"' EXIT; export PGDATABASE="$d" SQL_DIR="$w" SQL_LIST="$w/list.txt"
psql -Xqc "create table public._functions_before (migration int, signature text, body text)"
for n in 9001 9002 9003; do
  echo "create table t$n (a int); insert into public._functions_before values ($n, '(done)', 'select 1');" > "$w/${n}_t.sql"
  echo "drop table t$n; delete from public._functions_before where migration = $n;" > "$w/${n}_undo.sql"
done
echo "create table t9003 (a int); select 1/0;" > "$w/9003_t.sql"
(cd "$w" && md5sum 9*.sql | awk '{print $1" "$2}') > "$w/list.txt"
r() { out=$(node scripts/release-sql.mjs "$@" < /dev/null 2>&1); code=$?; }
ok() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1: $out"; bad=1; fi; }
has() { [ "$(psql -XAtqc "select to_regclass('public.t$1') is not null")" = t ]; }
r plan 9001 9002; ok 'plan opens no database and changes nothing' '[ $code = 0 ] && ! has 9001'
r run 9002 9001; ok 'the wrong order is refused' '[ $code != 0 ] && ! has 9002'
r run 9001 9003 9002; ok 'numbers must go up' '[ $code != 0 ] && ! has 9001'
r run 9001 9002 9003; ok 'it stops at the first error, the ones before stay, nothing of the failed one is left' '[ $code != 0 ] && has 9001 && has 9002 && ! has 9003 && grep -q "undo 9002" <<< "$out"'
r run 9001; ok 'a file that is there already is refused' '[ $code != 0 ] && grep -q already <<< "$out"'
r undo 9002; ok 'undo without a person is refused' '[ $code != 0 ] && has 9002 && grep -q "person at the keyboard" <<< "$out"'
PGHOST=db.example.invalid r run 9001; ok 'a database that does not answer is said' '[ $code != 0 ]'
echo "-- changed" >> "$w/9002_t.sql"; r plan 9002; ok 'a changed file is refused' '[ $code != 0 ] && grep -q md5 <<< "$out"'
if command -v script > /dev/null; then
  (cd "$w" && md5sum 9*.sql | awk '{print $1" "$2}') > "$w/list.txt"
  out=$( (sleep 1.5; echo "no") | script -qec "node scripts/release-sql.mjs undo 9002" /dev/null 2>&1); ok 'other words than asked: nothing happens' 'has 9002'
  out=$( (sleep 1.5; echo "undo 9002") | script -qec "node scripts/release-sql.mjs undo 9002" /dev/null 2>&1); ok 'the words typed by a person undo it' '! has 9002 && has 9001'
fi
exit $bad
