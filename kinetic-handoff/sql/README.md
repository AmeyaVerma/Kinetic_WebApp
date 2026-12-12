# Kinetic SQL drafts

Drafts for Ameya to review and adapt. **None of this has been applied to Supabase.** They were written against the live Kinetic-ERP-Mumbai schema as read (read only) on 10 Dec 2026, and dry-run on a local Postgres 16 copy of the parts they touch.

## Files

| File | What it adds | Screens |
|---|---|---|
| 001_kl_settings_gates_numbering.sql | `kl_settings` (the 11 Dec decisions as data), money gates `kl_sees_profit()` / `kl_sees_amounts()`, `kl_next_no()`, booking number trigger, HBL number from its own KLMTD counter | K03, K06, K14, K20 |
| 002_fleet_status_and_events.sql | `containers.fleet_status` + location columns, `container_status_transitions`, `container_events` with check and apply triggers, `kl_cancel_last_event()`, ISO 6346 check on new boxes | K08, K09, K10 |
| 003_booking_boxes_cro_status.sql | `bookings.booking_type`, CRO columns, `booking_containers` (one open booking per box), `kl_pickup_box()`, `kl_attach_import_box()`, `kl_booking_status()` | K03, K04, K05, K02 |
| 004_dnd.sql | D&D tariff + slabs (seeded with the CRO table), customer overrides, `kl_box_clock()`, `kl_dnd_amount()`, `dnd_billing` with a no-overlap constraint, `kl_raise_detention()` | K13, K07, K09, P02 |
| 005_mnr_estimates.sql | `mnr_estimates`, `mnr_estimate_lines` (staff), `mnr_estimate_line_costs` (Admin + Accounts), send-for-approval and decide functions | K12, K21 |
| 006_agency_agreements_soa.sql | Kinetic columns on the live `soa_agreements` / `soa_agreement_rates` / `soa_lines`, `bookings.canvassed_by_agent_id`, `kl_post_soa_line()`, `kl_post_commission()` | K16, K17, K18, P04 |
| 007_portal_rpcs.sql | Portal request function, customer and agent read functions, agent gate-move report, statement and dispute, staff accept | P01 to P04, K21 |
| 008_access_keys_and_money_lockdown.sql | New ticks in `access_catalogue`, restrictive Admin-only policies on SOA tables for Kinetic, `container_hire_costs`, notes on 4 leaks | K20 |
| 009_container_status_backfill.sql | Preview of mapping the 344 live boxes to the new statuses; the update is commented out | K08 |
| 010_sample_data_local_only.sql | Sample party, agent, depot, boxes, bookings, CRO and agreement for local tests | all |
| test/00_stub_existing_schema.sql | A small copy of the live tables and helper functions (bodies copied from live), fake `auth.uid()`, test users | |
| test/99_smoke_tests.sql | 70 checks: numbering, pickups, bad moves, holds, D&D days and amounts, no double billing, money hidden from staff, portals, SOA, M&R | |
| test/run_local.sh | Builds a throwaway local DB, runs everything twice, then the tests | |
| test/last_run.txt | Output of the last run: 70 of 70 passed | |

## How to run locally

```
PGHOST=/tmp PGPORT=5432 PGUSER=postgres bash test/run_local.sh
```

Needs Postgres 15 or 16 with `btree_gist` available. Never point it at Supabase: test/00 creates a fake `auth` schema and test users.

## Design rules used

1. **Kinetic only.** Every new behaviour checks `kl_settings.kinetic_rules` for the tenant, so RKS and Fedrex are untouched. RESTRICTIVE policies in 008 use `kl_tenant()` for the same reason.
2. **Money in its own rows.** RLS works on rows, not columns or jsonb keys, so every amount staff must not see sits in its own table (`dnd_tariffs`, `dnd_billing`, `mnr_estimate_line_costs`, `container_hire_costs`, the SOA tables). This follows the live `booking_charges` pattern.
3. **Two money levels.** `kl_sees_profit()` = Admin only, not tickable (sell, buy, rebate, profit, agreements, commission, SOA, lease rates). `kl_sees_amounts()` = Admin or the `kl.amounts.view` tick (Accounts): invoice, D&D and M&R amounts, never profit.
4. **Status from events.** Box status only changes through `container_events`; booking status is computed by `kl_booking_status()`. Nothing typed.
5. **Portals only request.** Portal users never write to bookings or boxes; they call the 007 functions, which create `approvals` rows that staff accept.
6. **Re-runnable.** Every file can run twice (tested).

## Before applying on a Supabase branch

- Confirm the `bls.status` / `bls.lifecycle` values used in `kl_booking_status()` ('Approved', 'Released') match the live BL module.
- Confirm which KLINV row the live invoice code uses (`KLINV@2627` or `KLINV@ALL`; both exist at 5).
- `kl_size_group()` maps the live type `HD` to `GP` (330 boxes are 20 FT HD). Confirm what HD means.
- Decide the go-live counter reset (commented at the end of 001).
- Run 009's preview and agree the mapping before running its update.
- Replace the hard-coded Kinetic tenant id in the seeds if you apply on a branch with another id.
