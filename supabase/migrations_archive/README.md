# Archived migrations 0001 to 0546

These 346 files were squashed into `supabase/migrations/0000_baseline.sql` on 10 Dec 2026. They are kept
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
5. Check: a fresh database built from `0000_baseline.sql` alone was dumped again and matched the replayed
   database exactly (schema, storage, cron and data).

## Gaps: the files here cannot rebuild live on their own

The replay stopped on these and needed a fix that exists only in the scratch replay. Each one is a place where
live may differ from the baseline, so `scripts/baseline/compare-with-live.mjs` must be run before merging.

| File | Problem | What the replay did |
|---|---|---|
| 0004, 0055 | Insert Kinetic Line and RKS with random ids, while later files hard-code the live ids | Used the live ids 346b813c-... (Kinetic) and 1aca8f16-... (RKS) |
| 0056 | Creates a trigger on a function no file has defined yet (0058 defines it) | Stub function, replaced by 0058 |
| 0086 | File is cut off in the middle of the `hs_countries` insert | Ended the insert after the US row; anything after that point is unknown |
| 0133, 0145, 0159, 0504 | `ff_shipments` columns used by migrations and the app but added by no file: airline, flight_no, awb_no, lr_number, origin_port_id, destination_port_id, carrier_booking_ref, booking_party_id, shipper_party_id, consignee_party_id, notify_party_id, volume_m3, chargeable_weight_kg | Added them (text, uuid or numeric, no foreign keys). Live types and keys unknown |
| 0170, 0174, 0176 | Only notes plus part of the SQL; each says the full text is in the applied migration on live | Ran what is here. Missing from the baseline: `member_add_precheck`, `member_add_finish`, `require_employee_kyc`, `set_require_employee_kyc`, table `member_adds`, `work_list`, and the KYC function changes |
| 0315 | Calls `is_fedrex_tenant()`, first defined in 0400, so live did not apply the files in number order | Ran 0400 straight after 0314 |
| 0230, 0239, 0241 | Data checks that expect live rows | Turned the checks into notices |
| 0258 | Rewrites function text that, in the replay, was not in the expected shape | Later files redefine those functions in full, so likely fine; the compare will tell |
| 0254 to 0265 | Written to be applied through execute_sql, so live's migration history likely has no row for them | Nothing needed for the baseline; noted for the history step below |
| Many | Headers say "NOT APPLIED until Ameya says yes"; most were applied later, but 0047, 0048 and 0052 (data deletes) can't be confirmed from the files | Ran them all |

The fastest way to close these gaps: run the compare, then copy each live-only definition from
`baseline-check/live_schema.sql` into `0000_baseline.sql` (live is the truth). Live's migration history
(`supabase_migrations.schema_migrations.statements`) also holds the full text of 0170, 0174 and 0176.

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
