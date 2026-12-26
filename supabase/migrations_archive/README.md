# Archived migrations 0001 to 0546

These 346 files were squashed into `supabase/migrations/0000_baseline.sql` on 10 to 11 Dec 2026. They are kept
here as history only. The Supabase CLI reads `supabase/migrations/` alone, so nothing in this folder is ever
applied again. Do not add new files here: new migrations go in `supabase/migrations/` as 0547, 0548, ...

## What the baseline covers

Every file in this folder, 0001 to 0546 (with the usual gaps in numbering), as they stood on `main` at
2bc37d8. Migrations written after that (PR 1's 0560 to 0563, DEV 24's next ones) stay as ordinary
numbered files after the baseline. 0560 to 0563 were tested on a database built from the baseline and
apply cleanly.

## How it was built

1. Every file here was run in number order into an empty local Supabase stack (Postgres 17, CLI 3.6).
2. `supabase db dump --local` gave the schema. The parts that command leaves out were added from the same
   database: storage buckets and storage policies, the `on_auth_user_created` trigger, the pg_cron jobs.
3. The rows the old migrations insert (masters, access catalogue, lifecycle steps, the three company rows
   and their settings) were added as data. `audit_log` rows are left out; `push_config` is rebuilt as 0209
   did it (a fresh random cron key).
4. The `test_archive` schema is left out on purpose: on live it holds copies of deleted test records.
5. Compared with live (read-only queries, 11 Dec 2026) and corrected to match it; see "Compared with live".
6. Check: a fresh database built from `0000_baseline.sql` alone was compared again with live's results and
   matched; PR 1's 0560 to 0563 apply cleanly on top of it.

## Compared with live (11 Dec 2026)

Read-only queries on Kinetic-ERP-Mumbai (Postgres 17.12; last history row 20261210170257
kp7_0320_retire_tab_layer) fingerprinted every table (columns, constraints, indexes, policies, triggers,
grants, RLS, views), every function (definition and grants), enums, storage buckets and policies, the
auth trigger, cron jobs, extensions, column order and the public schema's default privileges. Nothing on live
was changed.

What differed, and what was done (live is the truth, so live's definition was copied in):

| Object | Difference | Now |
|---|---|---|
| `member_adds` table | On live, in no file | Copied from live (columns, key, RLS, admin read policy, grants) |
| `ff_shipments` | Live has `vehicle_no` and foreign keys from booking/shipper/consignee/notify party ids to `parties`; the drift columns sit earlier in live's column order | Copied; the 13 drift columns' guessed types turned out right |
| `kyc_waiting`, `member_add_precheck`, `require_employee_kyc`, `set_require_employee_kyc`, `work_list` | On live, in no file (the cut-down 0170/0174/0176) | Copied from live, with live's grants |
| `member_add_finish`, `kyc_save_details`, `set_person_status`, `rks_add_customer_or_agent`, `notify_invoice_events`, `fold_container_numbers`, `master_delete`, `save_invoice` | The files' last version differs from what live runs | Live's version copied in; `member_add_finish` also lost its `authenticated` grant, as on live |

Everything else matched. 87 functions still read differently from live only because live stores them
without their `--` comments (or with different spacing); with comments and spacing ignored they are the
same, so the baseline keeps the commented text. Two things are only on one side by design: `test_archive`
(live only, deleted test records) and Supabase's own `realtime.messages` publication (made by the platform).

To repeat the check: run `scripts/baseline/fingerprint-schema.sql` and `scripts/baseline/fingerprint-functions.sql`
(both read only) on live and on a database built from the baseline, and compare the output line by line. Lines
starting `f:` in the first file differ by comments alone; the second file is the one to trust for functions.
`scripts/baseline/compare-with-live.mjs` does a full dump comparison instead, but needs the live database password.

## Gaps: the files here cannot rebuild live on their own

The replay stopped on these and needed a fix that exists only in the scratch replay. The comparison with live
above has since settled every one of them that touches the schema.

| File | Problem | What the replay did |
|---|---|---|
| 0004, 0055 | Insert Kinetic Line and RKS with random ids, while later files hard-code the live ids | Used the live ids 346b813c-... (Kinetic) and 1aca8f16-... (RKS) |
| 0056 | Creates a trigger on a function no file has defined yet (0058 defines it) | Stub function, replaced by 0058 |
| 0086 | File is cut off in the middle of the `hs_countries` insert | Ended the insert after the US row; anything after that point is unknown |
| 0133, 0145, 0159, 0504 | `ff_shipments` columns used by migrations and the app but added by no file: airline, flight_no, awb_no, lr_number, origin_port_id, destination_port_id, carrier_booking_ref, booking_party_id, shipper_party_id, consignee_party_id, notify_party_id, volume_m3, chargeable_weight_kg | Added them; the live compare confirmed the types and added live's four party foreign keys and `vehicle_no` |
| 0170, 0174, 0176 | Only notes plus part of the SQL; each says the full text is in the applied migration on live | Ran what is here; the missing table and functions were then copied from live |
| 0315 | Calls `is_fedrex_tenant()`, first defined in 0400, so live did not apply the files in number order | Ran 0400 straight after 0314 |
| 0230, 0239, 0241 | Data checks that expect live rows | Turned the checks into notices |
| 0258 | Rewrites function text that, in the replay, was not in the expected shape | Later files redefine those functions in full; the compare found them matching live |
| 0254 to 0265 | Written to be applied through execute_sql, so live's migration history likely has no row for them | Nothing needed for the baseline; noted for the history step below |
| Many | Headers say "NOT APPLIED until Ameya says yes"; most were applied later, but 0047, 0048 and 0052 (data deletes) can't be confirmed from the files | Ran them all |

Reference rows (masters, catalogue) come from the files, not from live, since live's rows are client data.
0086's cut-off `hs_countries` insert means a fresh database has fewer HS country rows than the file meant.

## One-time step on live after merging

The baseline never runs on live. Live only needs a history row saying 0000 is applied, so a future
`supabase db push` or `supabase migration list` does not try to run it there.

1. Back up the history first (read only):
   `select version, name, statements from supabase_migrations.schema_migrations order by version;`
   Keep that export: it is the only full copy of 0170, 0174 and 0176.
2. Record the baseline as applied, with either of these:
   - CLI: `npx supabase@3 migration repair --status applied 0000 --db-url "$LIVE_DB_URL"`
   - SQL: `insert into supabase_migrations.schema_migrations (version, name, statements) values ('0000', 'baseline', '{}') on conflict (version) do nothing;`

Do not mark or delete the old history rows. Live's rows use the timestamp versions that `apply_migration`
gave them, never matched these file numbers, and the DEV chats apply new migrations through
`apply_migration`, which does not read local files. Nothing else on live changes.

## Rollback

Revert the squash commit (or the merge commit) in GitHub. The 346 files move back into
`supabase/migrations/` and the baseline file goes away. If step 2 above was run, also remove its row:
`delete from supabase_migrations.schema_migrations where version = '0000';`
