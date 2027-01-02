# claude/party-names-caps: every party name in capitals

Ameya, 31 Dec: "all parties should have their names in CAPS everywhere, no matter if it is input in small letters".
All three companies (RKS, Kinetic, Fedrex).

## What changed
- SQL 4500 (`supabase/migrations/4500_party_names_caps.sql`):
  - trigger `a000_party_name_caps` on 28 tables capitalises party names on every insert, and on update only when
    the name itself changed. It runs before every other BEFORE trigger.
  - Masters: parties (legal and display name), lines, chas, vendors, agents, cfs_customers, cfs_vendors, cfs_lines,
    cfs_parties. Copies: bookings, ff_shipments, invoices, vendor_bills, sales_purchase_docs, agent_debit_notes,
    kl_agent_notes, soa_rebate_invoices, ff_vendor_lines, quotations, enquiries, portal_saved_parties and the Fedrex
    cfs_job_orders, cfs_invoices, cfs_noc, cfs_tariffs, cfs_bills, cfs_notes, cfs_advances.
  - Shipper, consignee and notify party boxes (name plus address): first line only.
  - Converts existing names once, with that table's own triggers off for the one update. Old values go to
    `_caps_4500_before`.
- Forms: `src/lib/partyName.ts` (capsName). Used in RKS Add customer/agent, add-from-booking (masterPickers),
  agent edit (legal name), Lines master, Fedrex pickers (CHA/shipper/consignee) and Fedrex masters (name, legal
  name, line name; the Excel import too).

## Live today (read on 31 Dec, before 4500)
Names not yet in capitals: parties 34 Kinetic + 37 RKS, lines 11 + 11, agents 5 + 9, vendors 6 (Kinetic),
Fedrex customers 52, Fedrex vendors 59, cfs_lines 4, cfs_parties 2. Copies: bookings 21 fields, ff_shipments 39,
invoices 16 (all Draft, none issued), agent_debit_notes 10, sales_purchase_docs 6, cfs_tariffs 11.
Same name once capitalised, left as two rows (not merged): Fedrex customer MOHIT INTERNATIONAL, Fedrex vendor
INTERGLOBE AVIATION LIMITED. No unique index clash (the name indexes already use lower()).

## Order
1. Run `supabase/migrations/4500_party_names_caps.sql` (needs 4097 already run). Numbered 4500, well past the release numbers, because 4080 and then 4082 were taken by releases while this waited.
2. Run `supabase/proofs/4500_proof.sql`: 7 rows, all true.
3. Merge and deploy the app. Order does not matter much: the database already capitalises.

The branch `claude/fedrex-tariff-needs-customer` (3921) adds Fedrex customers in capitals; 4500 covers new rows
either way, and its tariff link matches by lower() so the order of the two does not matter.

## Tested
- 4500 (renumbered from 4080 and 4082 on 2 Jan, retested on main 0f4eee4), its proof (7/7), and 4500_undo on a local Postgres 16 with stub tables: names converted, shipper address
  kept, issued-invoice guard not tripped by an untouched or same-in-small-letters name, a guard later in the order
  sees the capital name, unique lower() index still refuses a duplicate, undo restores every old value, rerun refused.
- Changed .ts/.tsx files compile as TypeScript (syntax). Not run: npm ci, tsc -b, oxlint, vite build, the test
  suite (the packages were not installed in this session).
- Not run on live.

## Left out
surveyors, empty depots, the CFS master, Zoho's own contact tables (Zoho keeps its names), and history/log name
columns. Zoho sync matches contacts by GSTIN first, so it is not affected.

## Undo
Run `supabase/migrations/4500_undo.sql` (puts every old name back from `_caps_4500_before`, drops the triggers).
App: revert the merge commit.
