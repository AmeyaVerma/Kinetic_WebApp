# Fedrex the RKS way (Siddharth, 20 Dec 2026: "Build it")

Branch `fedrex-rks-way`. Not on main, not live. SQL 2240 written, not applied.

## What changed
- Look: Fedrex glass top bar and hero in the logo colours (coral #C4372F, amber #D88A1E), `styles/fedrex-glass.css`; full width with tools on the left beside the logo (shared `full-width.css`).
- Animations: the RKS motion kit (60 + 15) also runs for Fedrex (`html[data-tenant='fedrex']`); Kinetic unchanged. cfs/ui Card, Tile (count-up), Table (row stagger), Chip (pop), Pills (press).
- Job order page: header card with the ship (next step, late days), 9 tabs kept in `?tab=`: Overview, Job order (+ transhipment legs), Containers (paste numbers, ISO check digit, weight over 30,480 kg), Documents, Lifecycle (19 steps, own dates, untick needs a reason), Invoicing (payments with UTR/TDS/advice, Make receipt, bills), Mail log, Comments, History (search, filter). More menu: copy number, hold, change type, close, reopen, cancel before CFS IN (Admin).
- New pages: DSR `/cfs/dsr`, Vessels and voyages `/cfs/vessels` (review then apply ETA/IGM to open job orders not yet at port, legs follow), Finance `/cfs/finance` (Zoho note until connected; Profit Admin only), Payment receipt `/cfs/invoices/:id/receipt`.
- Reports: R01-R16 from his Reports tab sheet; chips with counts, red/amber rows, totals; money reports Accounts and Admin.
- Fixes: lists read past 1,000 rows; today is the India date; job order list ETA as DD/MM/YYYY.

## Waits for
- His yes to apply SQL 2240 (lifecycle steps, legs, receipts, receipt numbers FRC/MSW26-27/001 and FRC/DRT26-27/001, cancel, DSR remarks). Screens say "needs the Fedrex database update" until then.
- His yes to merge to main (main deploys live).
- Invoice series (0885 or 0001): his to pick later; numbers stay typed by hand.
- Best-CFS ideas: none picked yet.
