#!/usr/bin/env bash
# SQL 1960 (RKS staff Finance) against a throwaway database on a local Postgres. Run from the repo root.
set -euo pipefail
db="staff_fin_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
out=$(psql -v ON_ERROR_STOP=1 -q -X -d "$db" -f tests/finance/staff-db.sql 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -E "PASS|FAIL|ok$|FAILED|ERROR" || true
echo "$out" | grep -q "staff-finance-db ok"
