#!/usr/bin/env bash
# What a login can read through any function, on copies of a LOCAL database with every ERP file up to 3758 (as for tests/kinetic/kl-portal-db.sh). About 5 minutes.
#  1. No customer or agent of RKS or Kinetic reads a planted SECRET (MBL, agent, vendor, unapproved proforma, our notes), with only 3800 to 3804 and with all files.
#  2. RKS customers and staff read the same with 3800 to 3804 alone and with all files.
#  3. RKS staff read the same as before our files, but for the calls named in MEANT.
# Usage: PGHOST=<socket folder> [PGPORT=..] bash tests/portal/portal-answers-db.sh <database>
set -uo pipefail
from="${1:?give the name of a local copy}"; case "${PGHOST:-}" in /*) ;; *) echo "PGHOST must be a local socket folder"; exit 1;; esac
root="$(cd "$(dirname "$0")/../.." && pwd)"; m="$root/supabase/migrations"; p="portal_ans_$$"; w="${KEEP:-$(mktemp -d)}"; bad=0
drop() { for d in $(psql -qXAtc "select datname from pg_database where datname like '$p%'" postgres); do psql -qXc "drop database $d" postgres; done; }
trap 'drop; [ -n "${KEEP:-}" ] || rm -rf "$w"' EXIT
build() { psql -qXc "create database ${p}_$1 template $from" postgres || exit 1; for n in $2; do psql -qX -v ON_ERROR_STOP=1 -1 -d "${p}_$1" -f "$(ls "$m/$n"_*.sql | grep -vE '_(undo|proof)\.sql$')" > /dev/null 2>"$w/err" || { cat "$w/err"; exit 1; }; done; }
rks='3800 3801 3802 3803 3804'; build alone "$rks"; build all "$rks 3810 3811 3812 3820 3821 3822 3823 3824 3830"; build before ''
# one copy for each group of logins: they all insert the same made-up records, so two in one database would wait for each other
ask() { local d="${p}_$1_$2"; psql -qXc "create database $d template ${p}_$1" postgres && psql -X -d "$d" -v only="$2" -f "$root/tests/portal/portal-answers-db.sql" > "$w/$1.$2" 2>&1; psql -qXc "drop database $d" postgres; }
jobs_='before:ra before:rd alone:rc alone:ro alone:ra alone:rd all:rc all:ro all:ra all:rd all:kc all:ko all:kag'
for j in $jobs_; do while [ "$(jobs -rp | wc -l)" -ge 4 ]; do wait -n; done; ask "${j%:*}" "${j#*:}" & sleep 1; done; wait
for j in $jobs_; do grep -q 'portal-answers ok' "$w/${j%:*}.${j#*:}" || { echo "FAIL ${j} stopped early"; tail -2 "$w/${j%:*}.${j#*:}"; bad=1; }; done
say() { if [ -s "$w/diff" ]; then echo "FAIL $1"; cut -c1-300 "$w/diff" | head -20; bad=1; else echo "PASS $1"; fi; }
planted='SECRET|424242|535353|636363|747474|434343|313131|626262|919191'
# an agent login sees its own agent name
for s in alone all; do cat "$w/$s".* | grep -aE '^[rk](c(adm|view|acc)|other|agent)\|' | sed 's/SECRETAGENT//g' | grep -aE "$planted" > "$w/diff"; say "$s: no customer or agent login reads what our rules hide"; done
cat "$w"/all.* | grep -aE '^[rk](c(adm|view|acc)|agent)\|' | grep -a 818181 > "$w/diff"; say "all: nobody reads the invoice of another customer"
# meant: the first "view as" is for Admins only (rule 24); the customer approves a HBL draft before we do, and the staff list says how; a login needs a full KYC, and an Admin or the box for it
MEANT='view_as_portal|approve_ff_doc_file|rks_hbl_draft_reviews|portal_staff_login_precheck|portal_staff_login_remove|portal_staff_login_role|portal_staff_logins'
# without the clock, without the words of a refusal (who is refused must stay the same), and without the fields the shared rules add for the pages: kind, status_text, portal_rules
lines() { cat "$w/$1".$2 | grep -a '^r' | grep -avE '^[a-z]+\|(rows of |_|erp_alive)' | sed -E 's/, "(kind": "(ff|bk)|status_text": (null|"[^"]*")|portal_rules": (true|false))"?//g; s/-1[0-9]{9}-/-T-/g; s/\|REFUSED .*/|REFUSED/' | sort; }
fns() { cat "$w/$1".$2 | grep -a '^r' | cut -d'|' -f2 | sort -u; }
same() { comm -12 <(fns "$1" "$3") <(fns "$2" "$3") > "$w/both"; diff <(lines "$1" "$3" | awk -F'|' 'NR == FNR { b[$0]; next } $2 in b' "$w/both" -) <(lines "$2" "$3" | awk -F'|' 'NR == FNR { b[$0]; next } $2 in b' "$w/both" -) | grep -a '^[<>]'; }
# 3824 takes the old Kinetic customer calls away from every login; at RKS they only ever refused or were empty
same alone all 'r*' | grep -avE '\|(kl_customer_(booking|box_clock|invoices|my_bookings))\(' > "$w/diff"; say 'RKS: the same answers with 3800 to 3804 alone and with all files'
same before alone 'r[ad]*' | grep -avE "\|($MEANT)\(" | grep -av 'ragent|' > "$w/diff"; say 'RKS staff: the same answers as before our files, but for the calls that are meant to differ'
exit $bad
