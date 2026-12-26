#!/usr/bin/env bash
# What people typed on Office expenses and Local charges is still there after every file from 3580 on is undone, and is shown again when the files are run again.
# On a throwaway copy of a LOCAL copy that has all files run: bash tests/release/undo-keeps-db.sh <copy>
set -uo pipefail
export PGHOST="${PGHOST:-/var/run/postgresql}" PGOPTIONS='-c client_min_messages=warning -c search_path=public,extensions'
d="undo_keeps_$$"; m="$(dirname "$0")/../../supabase/migrations"; bad=0
createdb -T "${1:?give the copy}" "$d" || exit 1; trap 'dropdb --if-exists --force "$d"' EXIT
psql -Xq -v ON_ERROR_STOP=1 -d "$d" <<'S' || exit 1
with t as (select id from tenants where company_kind = 'rks'), b as (insert into office_expense_bills (tenant_id, month, name, amount) select id, '2026-12-01', 'Undo test bill', 100 from t returning 1),
 r as (insert into office_expense_renewals (tenant_id, name, renew_by) select id, 'Undo test renewal', '2027-12-01' from t returning 1), i as (insert into office_expense_items (tenant_id, name, first_month) select id, 'Undo test item', '2026-12-01' from t returning 1) select 1 where false;
insert into lc_ports (tenant_id, port_id) select t.id, p.id from tenants t, (select id from sea_ports order by id limit 1) p where t.company_kind = 'rks' on conflict do nothing;
insert into lc_charges (tenant_id, name) select id, 'Undo test charge' from tenants where company_kind = 'rks';
insert into lc_rates (tenant_id, port_id, direction, charge_id, per, amount, valid_from) select c.tenant_id, (select port_id from lc_ports p where p.tenant_id = c.tenant_id limit 1), 'Import', c.id, 'bl', 100, '2026-12-01' from lc_charges c where c.name = 'Undo test charge';
insert into lc_rate_reasons (invoice_id, tenant_id, reason) select id, tenant_id, 'Undo test reason' from invoices order by id limit 1;
S
q="select (select count(*) from office_expense_bills), (select count(*) from office_expense_renewals), (select count(*) from office_expense_items), (select count(*) from lc_ports), (select count(*) from lc_charges), (select count(*) from lc_rates), (select count(*) from lc_rate_reasons)"
typed=$(psql -XAtq -d "$d" -c "$q")
run() { local o; o=$(psql -Xq -1 -v ON_ERROR_STOP=1 -d "$d" -f "$1" 2>&1 >/dev/null) || { echo "FAIL $(basename "$1"): $(echo "$o" | head -3)"; bad=1; }; }
for f in $(ls "$m"/3[5-7]*_undo.sql | sort -r); do [ "$(basename "$f" | cut -c1-4)" -ge 3580 ] && run "$f"; done
kept=$(psql -XAtq -d "$d" -c "$q")
open=$(psql -XAtq -d "$d" -c "select count(*) from unnest(array['office_expense_bills','office_expense_renewals','office_expense_items','lc_ports','lc_charges','lc_rates','lc_rate_reasons']) t, unnest(array['anon','authenticated']) r where has_table_privilege(r, 'public.' || t, 'select')")
for f in $(ls "$m"/3[5-7]*.sql | grep -v undo | sort); do [ "$(basename "$f" | cut -c1-4)" -ge 3580 ] && run "$f"; done
again=$(psql -XAtq -d "$d" -c "$q")
echo "typed $typed, after the undo $kept, after running again $again, open to a login while undone: $open"
[ "$bad" = 0 ] && [ "$typed" = "$kept" ] && [ "$typed" = "$again" ] && [ "$open" = 0 ]
