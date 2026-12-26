#!/usr/bin/env bash
# SQL 3470 (Pay now, HBL answer by mail) against a throwaway database on a local Postgres (PGHOST/PGPORT/PGUSER as usual). Run from the repo root.
set -euo pipefail
db="portal_pay_test_$$"
psql -qc "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if; end \$\$" postgres # a new cluster has none
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
out=$(psql -v ON_ERROR_STOP=1 -q -X -A -t -d "$db" -f tests/portal/pay-db.sql 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -E "FAIL|ERROR|MISSING|OPEN" && exit 1
echo "$out" | grep -c "PASS"
echo "$out" | grep "pay-db ok"
