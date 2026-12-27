# fr/002-mswc-buying-rates-drt-noc (Fedrex Terminals only)

Status: LIVE, 27 Dec 2026, approved by Siddharth. SQL 3906 and the MSWC rates (version 1) ran first, then the website.

## What changed
1. **CFS purchase rates** (Masters, tab "CFS purchase rates"): what MSWC or DRT charges Fedrex, with versions, free days, ground rent by day slabs, double rent for special and HAZ boxes. The bill's own date picks the version.
2. **Purchase invoices**: a bill from a CFS with rates is checked line by line, on the form and on the saved bill (billed, by the rates, too much). "Fill from the MSWC rates" puts the charges in from the boxes of the job order. It informs only: approving is not stopped.
3. **NOC to DRT**: the PDF is the letter to CONCOR that the office uses, with NOC validity and gate pass date. The NOC form has "NOC and gate pass valid till" (DO validity, else tomorrow). The MSWC NOC is as before.
4. Seven new charges that are only for purchase invoices; the sales invoice and customer tariffs do not offer them.

Kinetic and RKS: no shared file or function changed.

## Order
1. SQL `3906_fedrex_buying_rates_drt_noc.sql`, then `supabase/proofs/3906_proof.sql` (every row true).
2. The MSWC rates, by one SQL block that is kept out of this public repository (Fedrex Dev holds it).
3. Website (merge to main). No server function.

## Tested
Rate sums (`tests/cfs/buy-rates.test.mjs`, made-up rates), database rules and undo (`tests/cfs/cfs-db.sh`), full `npm run test:release` (102 of 103 at first; the record of Fedrex's own files, `tests/release/fedrex.json`, was renewed for the 11 files changed here and then passed). Clicked through on a local copy: rates page, new version, bill filled, a rate raised by 1,000 and flagged, DRT NOC saved and its PDF read, phone width.

## Not tested
A real login on the live site. Reading a real MSWC bill from a PDF against these rates.

## Open with Sandesh
- Day 15 (first paid day): slab 1 to 3 again (set now), or slab 13 to 15? One switch on the rates page.
- The empty box rate from day 11 (partly hidden in the photo).

## Undo
Website: revert the merge commit. SQL: `3906_undo.sql`; it refuses while buying rates exist, so delete those first (`delete from public.cfs_buy_rates; delete from public.cfs_buy_tariffs;`), only if they are kept elsewhere.
