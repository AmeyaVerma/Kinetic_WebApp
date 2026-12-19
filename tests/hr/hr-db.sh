#!/usr/bin/env bash
# SQL 2050 (RKS HR tab) against a throwaway database on a local Postgres, on stand-ins for the live tables it touches. Run from the repo root.
set -euo pipefail
db="hr_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
out=$(psql -v ON_ERROR_STOP=1 -q -X -d "$db" -f tests/hr/hr-db.sql 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -q "hr-db ok" && echo "hr-db ok"
