#!/usr/bin/env bash
# SQL 1950 (+1951) against a throwaway database on a local Postgres (PGHOST/PGPORT/PGUSER as usual). Run from the repo root.
set -euo pipefail
db="books_margin_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
out=$(psql -v ON_ERROR_STOP=1 -q -X -d "$db" -f tests/zoho/books-margin-db.sql 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -E "PASS|FAIL|ok$|FAILED|ERROR" || true
echo "$out" | grep -q "books-margin-db ok"
