#!/usr/bin/env bash
# SQL 3810, 3811, 3812 and 3830 (the portal rules at Kinetic) on throwaway databases of a local Postgres (PGHOST/PGPORT/PGUSER as usual). Run from the repo root.
#  1. Every RKS check of pay-db, rules-db, sheet-db and staff-db runs twice, on 3800 to 3804 alone and with the new files on top. Both runs must pass the same checks.
#  2. kl-shared-db.sql: RKS answers compared byte for byte, Kinetic freight and NVOCC, the switch off and on, and every undo.
set -euo pipefail
here="$(pwd)/tests/portal"; mig="$(pwd)/supabase/migrations"; base="kl_shared_$$"; w=$(mktemp -d)
p() { psql -v ON_ERROR_STOP=1 -q -X -A -t "$@"; }
trap 'for d in "$base" "${base}_a" "${base}_b" "${base}_k"; do psql -qc "drop database if exists $d" postgres; done; rm -rf "$w"' EXIT
abs() { sed -e "s#\\\\ir ../../supabase/migrations/#\\\\i $mig/#" -e "s#^\\\\ir #\\\\i $here/#"; }
upto() { sed "\\#$2#,\$d" "$here/$1" | abs; }                    # the lines before a mark
part() { sed -e "1,\\#$2#d" -e "\\#$3#,\$d" "$here/$1" | grep -v '^\\ir ' ; }   # the lines between two marks, without the files they load

{ upto pay-db.sql 3800_portal; upto rules-db.sql 'shown with the old button before'; upto sheet-db.sql 3804_portal; upto staff-db.sql 3803_portal
  for f in 3800_portal_pay_now_and_hbl_by_mail 3801_portal_invoice_pdf 3802_portal_rules_customer_side 3803_portal_rules_staff_side 3804_portal_customer_sheet; do echo "\\i $mig/$f.sql"; done
  cat "$here/kl-shared-base.sql"; } > "$w/base.sql"
{ part pay-db.sql 3800_proof '^.ir rules-db'; part rules-db.sql 3802_proof '^.ir sheet-db'; part sheet-db.sql 3804_proof 3804_undo; echo 'delete from portal_activity;'; part staff-db.sql 3803_proof 3803_undo; } \
  | sed "s/^.*as a Tax Invoice it needs its own copy/select set_config('app.payment_report', '1', false), set_config('app.booking_close', '1', false); update invoices set published_to_portal = true where id = u(410); select set_config('app.payment_report', '', false), set_config('app.booking_close', '', false); &/; s/from tenants)/from tenants where company_kind = 'rks')/g" > "$w/rks.sql" # with 3802 in, a Tax Invoice needs its own press first; and there is more than one company here
new() { for f in 3810_portal_rules_switch 3811_portal_rules_customer_side 3812_portal_rules_staff_side; do echo "\\i $mig/$f.sql"; done; echo "\\i $here/kl-shared-fill.sql"; echo "\\i $mig/3830_portal_rules_on.sql"; }

psql -qc "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if; end \$\$" postgres
psql -v ON_ERROR_STOP=1 -qc "create database $base" postgres
p -d "$base" -f "$w/base.sql" > "$w/base.out" 2>&1 || { tail -5 "$w/base.out"; exit 1; }
for d in a b k; do psql -qc "create database ${base}_$d template $base" postgres; done

p -d "${base}_a" -f "$w/rks.sql" > "$w/a.out" 2>&1 || { tail -5 "$w/a.out"; exit 1; }
new > "$w/new.sql"; p -d "${base}_b" -f "$w/new.sql" > "$w/new.out" 2>&1 || { tail -5 "$w/new.out"; exit 1; }
p -d "${base}_b" -f "$w/rks.sql" > "$w/b.out" 2>&1 || { tail -5 "$w/b.out"; exit 1; }
n=$(grep -c 'PASS ' "$w/a.out")
diff <(grep -o 'PASS .*' "$w/a.out") <(grep -o 'PASS .*' "$w/b.out") || { echo "RKS checks differ"; exit 1; }
echo "RKS: the same $n checks pass before and after"

stops() { p -1 -d "$1" -f "$mig/$2.sql" > "$w/s.out" 2>&1 && { echo "$2 did not stop"; exit 1; }; grep -q "$3" "$w/s.out" || { tail -3 "$w/s.out"; exit 1; }; }
for f in 3810_portal_rules_switch 3811_portal_rules_customer_side 3812_portal_rules_staff_side; do stops "${base}_b" "$f" 'has already been run'; p -1 -d "${base}_a" -f "$mig/$f.sql" > /dev/null 2>&1; done
stops "${base}_b" 3830_portal_rules_on 'has already been run'; stops "${base}_a" 3830_portal_rules_on 'run these files first: 3820, 3821, 3822, 3823, 3824'
echo "A second run stops, and 3830 waits for 3820 to 3824"

p -d "${base}_k" -v mig="$mig" -v here="$here" -f "$here/kl-shared-db.sql" > "$w/k.out" 2>&1 || { tail -8 "$w/k.out"; exit 1; }
grep -E 'FAIL|ERROR|MISSING|OPEN|\|(OFF|ON|EMPTY)$' "$w/k.out" && exit 1
echo "Kinetic: $(grep -c 'PASS ' "$w/k.out") checks pass"
grep "kl-shared-db ok" "$w/k.out"
