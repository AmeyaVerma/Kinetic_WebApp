# fr/013-blocks (Fedrex): five things that stopped work

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** Fedrex only; no RKS or Kinetic file is touched. From the full test of 28 Dec 2026 (F1 to F5).

## What was wrong, and now
- **F1** An edited draft proforma could not be saved: it sent the id of the invoice's own row in place of the container's. Now it sends the container.
- **F2** The boxes of a cancelled job order stayed locked for the corrected one and stayed in Pipeline. They are free at once and are gone from every yard screen and count; the list says "Cancelled". The refusal for a box that is really open names the other job order. A cancelled job order takes no Port in, and comes back only while its boxes are free.
- **F3** With one Admin a credit or debit note could never be approved. An Admin may decide their own, as with a purchase bill. Notes are on Approvals, and notes and purchase bills count on Home under "Approvals waiting".
- **F4** A deleted draft proforma stopped "Close job". It no longer counts.
- **F5** "+ Tariff for MSWC / DRT" in a customer opened an empty handling table that could not be saved. It opens with the handling lines.

## Going live, in order
1. SQL `3913_fedrex_blocks.sql`, then `supabase/proofs/3913_proof.sql`: every row true. No data is changed.
2. The website. Either order works; the site before it works with the new SQL.

No server function.

## Tested
- `tests/cfs/cfs-db.sh`: forward, back, forward, and new rules for each point, tried the wrong way and the right way.
- Click-through on a local copy with made-up data: F1, F2, F3, F5. F4 in the database rules. Release checks (quick) and tsc.
- Not tested: on live data, on a real phone.

## Undo
`3913_undo.sql` puts the four functions back; then the website before it.
