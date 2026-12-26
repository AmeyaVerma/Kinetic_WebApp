#!/usr/bin/env bash
# Taking everything back opens nothing wider and forgets nobody (3521, 3560): a pass for one door of an import is set aside and comes back, a person added to the
# container notices stays, and closing by itself is off again although an Admin had said yes. A release given up before the switch files is undone the same way. On a throwaway copy of a LOCAL copy that has all files run:
#   bash tests/release/undo-safe-db.sh <copy>
set -uo pipefail
export PGHOST="${PGHOST:-/var/run/postgresql}" PGOPTIONS='-c client_min_messages=warning -c search_path=public,extensions'
d="undo_safe_$$"; m="$(dirname "$0")/../../supabase/migrations"; bad=0
createdb -T "${1:?give the copy}" "$d" || exit 1; trap 'dropdb --if-exists --force "$d"' EXIT
psql -Xq -v ON_ERROR_STOP=1 -d "$d" <<'S' || exit 1
set session_replication_role = replica;
insert into bookings (id, tenant_id, booking_ref, module, direction, booking_date, workflow_status)
  select ('00000000-0000-4000-8000-00000000000' || n)::uuid, (select id from tenants where company_kind = 'kinetic'), 'TUNDO-' || n, 'nvocc', case when n = 4 then 'Export' else 'Import' end, current_date, 'Booked' from generate_series(1, 4) n;
insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) select b.tenant_id, b.id, 'Undo test ' || v.r, 'Sample Admin', v.w, '{freight}' from bookings b
  join (values (1, 'BL only', 'BL'), (2, 'both, BL', 'BL'), (2, 'both, DO', 'DO'), (3, 'DO only', 'DO'), (4, 'export BL', 'BL')) v(n, r, w) on b.booking_ref = 'TUNDO-' || v.n;
insert into container_notice_people (tenant_id, user_id, only_late) select id, '00000000-0000-4000-8000-0000000000ff', false from tenants where company_kind = 'kinetic';
update kl_settings set value = 'true', updated_by = 'Sample Admin' where key = 'auto_close_on';
S
run() { local o; o=$(psql -Xq -1 -v ON_ERROR_STOP=1 -d "$d" -f "$1" 2>&1 >/dev/null) || { echo "FAIL $(basename "$1"): $(echo "$o" | head -3)"; bad=1; }; }
is() { local g; g=$(psql -XAtq -d "$d" -c "$2"); [ "$g" = "$3" ] || { echo "FAIL $1: $g, wanted $3"; bad=1; }; }
passes="select string_agg(replace(reason, 'Undo test ', ''), ' | ' order by reason collate \"C\") from release_overrides where reason like 'Undo test%'"
people="select count(*) from container_notice_people p join tenants t on t.id = p.tenant_id where t.company_kind = 'kinetic'"
is 'before' "$passes" 'BL only | DO only | both, BL | both, DO | export BL'
before=$(psql -XAtq -d "$d" -c "$people")
for f in $(ls "$m"/3[5-7]*_undo.sql | sort -r); do run "$f"; done
is 'a pass for one door does not open the other one' "$passes" 'both, BL | both, DO | export BL'
is 'a login cannot read what was set aside' "select count(*) from unnest(array['anon', 'authenticated']) r where has_table_privilege(r, 'public._release_overrides_3521', 'select')" 0
is 'the person added since stays' "$people" 1
is 'closing by itself is not on' "select count(*) from kl_settings where key = 'auto_close_on'" 0
for f in $(ls "$m"/3[5-7]*.sql | grep -v undo | sort); do run "$f"; done
is 'every pass is back' "$passes" 'BL only | DO only | both, BL | both, DO | export BL'
is 'nothing left aside' "select to_regclass('public._release_overrides_3521') is null" t
is 'the people as before' "$people" "$before"
is 'closing by itself waits for a yes' "select value::text from kl_settings where key = 'auto_close_on'" false
# given up before the switches: every undo file still goes through, although the files held back to the end were never run
for f in $(ls "$m"/3[5-7]*_undo.sql | sort -r); do run "$f"; done
held=' 3637 3659 3693 3699 3710 3721 3749 3758 '
for f in $(ls "$m"/3[5-7]*.sql | grep -v undo | sort); do case "$held" in *" $(basename "$f" | cut -c1-4) "*) ;; *) run "$f";; esac; done
is 'the files held back are not run' "select count(*) from _functions_before where signature = '(done)' and migration in (3637, 3659, 3693, 3699, 3710, 3721, 3749, 3758)" 0
for f in $(ls "$m"/3[5-7]*_undo.sql | sort -r); do run "$f"; done
is 'nothing is left marked as run' "select count(*) from _functions_before where migration between 3500 and 3799" 0
[ "$bad" = 0 ] && echo 'the undo opens nothing wider and forgets nobody: passed'
exit $bad
