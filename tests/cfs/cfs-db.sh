#!/usr/bin/env bash
# Fedrex Terminals on a real Postgres: every Fedrex database file from 0400 on, the new ones (3900 to 3928) twice forward and once back, then the rules. A throwaway database with made-up people and
# parties; nothing is read from the live one. Needs a local Postgres (PGHOST/PGUSER as usual). Run from the repo root:  bash tests/cfs/cfs-db.sh
set -uo pipefail
export PGHOST="${PGHOST:-/var/run/postgresql}" PGOPTIONS='-c client_min_messages=warning'
case "$PGHOST" in /*|localhost|127.0.0.1|postgres) ;; *) echo "this runs only on a local Postgres"; exit 2;; esac
db="cfs_test_$$"; m=supabase/migrations; bad=0
psql -Xq -v ON_ERROR_STOP=1 -c "create database $db" postgres || exit 2
trap 'psql -Xq -c "drop database if exists $db with (force)" postgres' EXIT
run() { psql -Xq -v ON_ERROR_STOP=1 ${2:-} -d "$db" -f "$1" 2>&1 >/dev/null | grep -v "transaction in progress" >&2; [ "${PIPESTATUS[0]}" = 0 ] || { echo "FAIL $1"; exit 1; }; }
run tests/cfs/cfs-db-base.sql
for f in 0400_fedrex_f1_company_setup 0401_fedrex_f2_f3_masters_tariffs 0402_fedrex_f4_f6_job_orders_yard 0403_fedrex_f8_invoicing 0404_fedrex_f9_approvals_bank_counts 0405_fedrex_live_fixes_out_guard_speed \
  0406_fedrex_fj8_job_close 0407_fedrex_fj1_masters 0408_fedrex_fj3_delivery_scan 0409_fedrex_fj4_charge_master 0410_fedrex_fj6_fj7_invoice 0411_fedrex_fj9_bills 0562_full_check_cfs_invoice_born_draft \
  2240_fedrex_rks_way 2440_fedrex_rks_invoicing_masters 2473_sync_fedrex_job_order_masters 2620_fedrex_jo_vessel_masters 4008_data_requests 4010_staff_terms; do run "$m/$f.sql" -1; done
# of the RKS file 4014 only what Fedrex reads: the table of answers and the rule of what a TDS declaration is
sed -n "/^create table if not exists public.tds_letter_checks/,/^create index/p; /^create or replace function public._tds_fold/,/^end \$f\$;/p; /^create or replace function public._tds_letter_name/,/k <= 2 \$f\$;/p" $m/4014_tds_letter_only.sql > /tmp/tds_$$.sql; run /tmp/tds_$$.sql -1; rm -f /tmp/tds_$$.sql
# and of RKS Finance what 3923 opens for Fedrex: no-dues certificates, office expenses, the tax rate
run tests/cfs/cfs-db-finance-base.sql; run $m/1550_no_dues_certificates.sql -1; run $m/3580_office_expenses.sql -1
sed -n "/^create table public.profit_tax_rates/,/^revoke all on public.profit_tax_rates/p; /^create function public.profit_tax_rate_set/,/^end \$f\$;/p" $m/4070_profit_cards.sql > "/tmp/$db.4070.sql"; run "/tmp/$db.4070.sql" -1; rm -f "/tmp/$db.4070.sql"
shape() { psql -XAtq -d "$db" -c "select md5(string_agg(x, '|' order by x)) from (
  select p.oid::regprocedure::text || md5(p.prosrc) x from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ 'cfs|office|no_dues|profit_tax'
  union all select table_name || '.' || column_name from information_schema.columns where table_schema = 'public' and table_name ~ '^cfs_'
  union all select tgrelid::regclass || pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid::regclass::text ~ '^cfs_'
  union all select tablename || policyname || coalesce(qual, '') || coalesce(with_check, '') from pg_policies
  union all select key || value from cfs_config) s"; }
new=(3900_fedrex_gate_out 3901_fedrex_purchase_scan_payments 3902_fedrex_masters_like_rks 3903_fedrex_invoice_numbers_like_rks 3904_fedrex_bank_from_zoho 3905_fedrex_terminal_on_voyage 3906_fedrex_buying_rates_drt_noc 3907_fedrex_sandesh_answers 3908_fedrex_customer_advances 3909_fedrex_suspend_login 3910_fedrex_staff_terms 3911_fedrex_storage_by_job_type 3912_fedrex_drt_purchase_rates 3913_fedrex_blocks 3914_fedrex_money 3915_fedrex_human_errors 3916_fedrex_invoice_approval 3917_fedrex_purchase_sales_link 3918_fedrex_gst_credit_notes 3919_fedrex_out_list 3920_fedrex_tds_declaration 3921_fedrex_tariff_needs_customer 3922_fedrex_other_billing 3923_fedrex_finance_like_rks 3924_fedrex_free_paid_days 3925_fedrex_bl_first 3926_fedrex_storage_paid_till 3927_fedrex_free_days_on_draft 3928_fedrex_profit_two_people)
before=$(shape)
for f in "${new[@]}"; do run "$m/$f.sql" -1; done
for f in "${new[@]}"; do psql -Xq -1 -v ON_ERROR_STOP=1 -d "$db" -f "$m/$f.sql" >/dev/null 2>&1 && { echo "FAIL $f runs a second time"; bad=1; }; done
after=$(shape)
for n in 3928 3927 3926 3925 3924 3923 3922 3921 3920 3919 3918 3917 3916 3915 3914 3913 3912 3911 3910 3909 3908 3907 3906 3905 3904 3903 3902 3901 3900; do run "$m/${n}_undo.sql" -1; done
[ "$(shape)" = "$before" ] || { echo "FAIL the undo files do not bring back what was there"; bad=1; }
for f in "${new[@]}"; do run "$m/$f.sql" -1; done
[ "$(shape)" = "$after" ] || { echo "FAIL a new run after the undo gives something else"; bad=1; }
for p in 3900 3906 3907 3908 3909 3910 3911 3912 3913 3914 3915 3916 3917 3918 3919 3920 3921 3922 3923 3924 3925 3926 3927 3928; do psql -XAtq -d "$db" -f supabase/proofs/${p}_proof.sql | grep -v "|t$" && { echo "FAIL the proof $p has a row that is not true"; bad=1; }; done
psql -Xq -v ON_ERROR_STOP=1 -d "$db" -f tests/cfs/cfs-db-rules.sql || bad=1
# with papers and payments in it, taking back loses nothing
psql -Xq -v ON_ERROR_STOP=1 -d "$db" -f tests/cfs/cfs-db-keep.sql >/dev/null || bad=1
for n in 3928 3927 3926 3925 3924 3923 3922 3921 3920 3919 3918 3917 3916 3915 3914 3913 3912 3911 3910 3909 3908 3907 3906 3905 3904 3903 3902 3901 3900; do run "$m/${n}_undo.sql" -1; done
[ "$(psql -XAtq -d "$db" -c "select (select count(*) from cfs_bill_files) || ' ' || (select count(*) from cfs_party_branches) || ' ' || (select count(*) from cfs_containers where empty_depot is not null)")" = '1 1 1' ] || { echo 'FAIL the undo lost papers, branches or depots'; bad=1; }
[ $bad = 0 ] && echo 'Fedrex database: files forward, back and forward, and every rule: passed'
exit $bad
