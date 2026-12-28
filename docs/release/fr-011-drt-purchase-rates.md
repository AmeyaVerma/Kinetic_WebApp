# fr/011: purchase rates of DRT

**Status: LIVE, 28 Dec 2026, approved by Siddharth ("put everything live").** Fedrex only. No shared file is changed.

## What changed
- Masters, CFS purchase rates: DRT has its own sheet. Handling is separate for DPD and Non-DPD; rail freight goes by weight slab in both directions (JNPT to D Node, D Node to JNPT); also port transport with and without scanning, scanning for boxes that came by rail (D1, D2), seal cutting, reworking below and above 50%.
- A DRT purchase invoice is checked against these: handling by the job order's type, rail freight by the box's weight. The edge of a slab belongs to the lower one (10 t is "up to 10"). Without a weight or a job type the check says so and claims nothing.
- "Fill from the DRT rates" fills handling. Rail freight, port transport and rail scanning are not filled in, because how a box came is not recorded; a note says so.
- DRT's sheet has no ground rent and no port transport rate: these are shown as not checked until they are typed.
- "Ceiling charges" is now "Sling charges" (a misreading of the MSWC paper).
- MSWC works as before.

## Order
1. SQL `3912_fedrex_drt_purchase_rates.sql`, then `supabase/proofs/3912_proof.sql` (all true).
2. The website.
3. Enter DRT's rates. They are not in this repo.

The rates must not be entered before the website is live: the old website would check every box against the first handling and rail rate.

## Tested
- `tests/cfs/cfs-db.sh`: files forward, back and forward, and the rules (type and weight slab kept, wrong ones refused).
- `tests/cfs/buy-rates.test.mjs`: type, slab edges, missing weight, one sum for several boxes, MSWC unchanged.
- Click-through on a local copy with made-up rates: sheet saved, bill filled, a rail charge above its slab found, 390 px wide.
- `npm run test:release -- --quick`: 112 of 112.

## Not tested
- A real DRT bill (none is on the live system), a real phone.

## To know
- The weight used is the cargo weight on the box. If DRT bills by gross weight, boxes near an edge fall in another slab.

## Undo
Website back first. Then take DRT's rates out (keep a copy) and run `3912_undo.sql`; it stops while such rates are there. The new charges stay in the charge master, switched off.
