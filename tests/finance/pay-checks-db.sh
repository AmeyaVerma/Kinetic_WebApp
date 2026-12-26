#!/usr/bin/env bash
# SQL 3302 (F5, F8, F9): the three rules a payment is checked with, on a throwaway database of a local Postgres. Run from the repo root as a user who may create databases.
set -euo pipefail
db="pay_checks_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
cut_fn() { awk -v f="public.$1(" 'index($0, "create or replace function " f) {on=1} on {print} on && /^\$\$;$/ {exit}' "$2"; }
{
  echo "create function public._bank_norm(p text) returns text language sql immutable as \$\$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) \$\$;"
  echo "create function public._bank_name_key(p text) returns text language sql immutable as \$\$ select x.w from regexp_split_to_table(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z ]', ' ', 'g')), '\\s+') with ordinality as x(w, n) where length(x.w) >= 4 and x.w not in ('LIMITED', 'INDUSTRIES', 'LOGISTICS', 'GLOBAL', 'PRIVATE') order by x.n limit 1 \$\$;"
  for f in _utr_on_line _payer_is _tds_fits; do cut_fn "$f" supabase/migrations/3302_receipt_checks.sql; done
  cat <<'SQL'
do $$ declare d constant text := 'RTGS-RATNRXXXXXXXXXXXXXX514-NITCO LIMITED-XXXXXXXXX230-RATNXXX0999'; begin
  -- the bank hides the middle of the UTR; its own reference works too, another UTR does not
  assert public._utr_on_line('RATNR52026122300401514', 'S15189032', d); assert public._utr_on_line('ratnr5202 6122300401514', 'S15189032', d); assert public._utr_on_line('S15189032', 'S15189032', d);
  assert not public._utr_on_line('RATNR52026122300401515', 'S15189032', d); assert not public._utr_on_line('HDFCR52026122300401514', 'S15189032', d); assert not public._utr_on_line('230', 'S15189032', d); assert not public._utr_on_line('', '', '');
  assert not public._utr_on_line('123456', 'S1', 'NEFT 123456 X'); -- a cheque number inside the text proves nothing
  assert public._payer_is('NITCO LTD', d, 'NITCO LTD'); assert public._payer_is('', d, 'Nitco Ltd'); assert not public._payer_is('NITCO LTD', d, 'JAYESH INDUSTRIES'); assert not public._payer_is('', '', 'NITCO LTD');
  -- the bank may run the words together; a shared first word like INTERNATIONAL proves nothing
  assert public._payer_is('', 'MMT/IMPS/WORLDCARGO/Axis Bank', 'WORLD CARGO LOGISTICS'); assert not public._payer_is('', 'MMT/IMPS/WORLDCARGO/Axis Bank', 'NITCO LTD');
  -- TDS: 2% exact, rounded up, on a part payment, added later; not the whole balance, not 5%
  assert public._tds_fits(320557.51, 341476, 0, 335064.85, 6411.15); assert public._tds_fits(320557.51, 341476, 0, 335064, 6412); assert public._tds_fits(320557.51, 341476, 0, 170000, 3252.58);
  assert public._tds_fits(320557.51, 341476, 3000, 0, 3411.15); assert not public._tds_fits(320557.51, 341476, 0, 0, 341476); assert not public._tds_fits(320557.51, 341476, 0, 1000, 340476); assert not public._tds_fits(320557.51, 341476, 0, 325000, 16027.88);
end $$;
SQL
} | psql -v ON_ERROR_STOP=1 -q -X -d "$db"
echo "pay checks: all passed"
