#!/usr/bin/env bash
# Fedrex gets the same answers from the database after the new files as before them: every function its people may call and every table they may read.
#   bash tests/release/fedrex-db.sh <local copy with the new files> <local copy before them>
# The list of permission boxes (access_items) is left out: a person who is Admin of Kinetic or RKS too sees those companies' boxes in it, wherever they stand.
# soa_other_admins is left out: 3451 changes it on purpose in every company (it counts the Admins of the open company, not those who happen to have it open).
# Lines for functions that are new, or that take a new form, are not compared: Fedrex could not ask them before.
set -euo pipefail
new=${1:?copy with the new files}; old=${2:?copy before them}; t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
export PGHOST=${PGHOST:-/var/run/postgresql}
case "$PGHOST" in /*|localhost|127.0.0.1) ;; *) echo "only on a local Postgres"; exit 2;; esac
for x in new old; do
  ten=$(psql -X -Atqc "select id from tenants where company_kind = 'fedrex'" "${!x}")
  psql -X -q -d "${!x}" -v ten="$ten" -f tests/release/answers-db.sql 2>/dev/null | grep -vE '\|rows access_items\||\|soa_other_admins\(\)\|' | sort > "$t/$x"
done
[ "$(wc -l < "$t/old")" -gt 1000 ] || { echo "FAIL: only $(wc -l < "$t/old") answers read, something is wrong with the copy"; exit 1; }
cut -d'|' -f1-3 "$t/old" | sort -u > "$t/keys"
awk -F'|' 'NR == FNR {k[$0]; next} ($1 "|" $2 "|" $3) in k' "$t/keys" "$t/new" > "$t/new2"
if ! diff "$t/old" "$t/new2" > "$t/d"; then echo "FAIL: Fedrex answers differ"; head -30 "$t/d" | cut -c1-250; exit 1; fi
echo "Fedrex: $(wc -l < "$t/old") answers, all the same"
