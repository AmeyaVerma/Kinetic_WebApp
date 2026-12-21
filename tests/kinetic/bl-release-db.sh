#!/usr/bin/env bash
# SQL 2460 (Kinetic BL release control and surrender tracker) against a throwaway database on a local Postgres, with stubs of the
# live functions it calls (read from the live database 21 Dec 2026). Then 2460_undo.sql. Run from the repo root.
set -euo pipefail
db="bl_release_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
p() { psql -v ON_ERROR_STOP=1 -q -X -d "$db" "$@"; }
p -f tests/kinetic/bl-release-db/00_stub.sql >/dev/null
p -f supabase/migrations/2460_kl_bl_release_control.sql >/dev/null 2>&1
p -f supabase/migrations/2460_kl_bl_release_control.sql >/dev/null 2>&1   # runs twice cleanly
out=$(p -f tests/kinetic/bl-release-db/20_tests.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -oE "ok: .*" || true
echo "$out" | grep -q "ALL TESTS PASSED"
p -f supabase/migrations/2460_undo.sql >/dev/null 2>&1
test "$(p -tAc "select count(*) from pg_proc where prosrc like '%kl_bl_release_problem%' or proname in ('kl_bl_release_problem','bl_sign_problem','kl_surrender_board','kl_set_surrender_step','kl_guard_bl_paid')")" = 0
echo "bl-release-db ok (2460 and its undo)"
