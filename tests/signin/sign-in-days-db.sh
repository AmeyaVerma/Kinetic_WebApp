#!/usr/bin/env bash
# SQL 2680 (15 and 30 day sign-ins) against a throwaway database on a local Postgres, on stand-ins for the live tables it touches. Run from the repo root.
set -euo pipefail
db="signin_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
out=$(psql -v ON_ERROR_STOP=1 -q -X -At -d "$db" -f tests/signin/sign-in-days-db.sql 2>&1) || { echo "$out"; exit 1; }
if echo "$out" | grep -E "\|(OPEN|MISSING|CHECK)$"; then exit 1; fi
echo "$out" | grep -q "signin-db ok" && echo "signin-db ok"
