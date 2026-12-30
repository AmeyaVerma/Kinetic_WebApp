# fr/020-rks-rules (Fedrex): the RKS rules that also fit a CFS

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** From Siddharth's answers on the RKS fixes (29 Dec 2026) and "wherever applicable use the same changes for fedrex" (30 Dec). Built on `fr/019-clean-papers`. No RKS, Kinetic or shared file is changed.

## What changed
- GST is 5% or 18% in total, never more (Siddharth, 30 Dec: "it can be 5% as well but nothing more than 18%"). The charge master takes no other rate, and an Admin changes the rate of a charge that is there; proformas, tax invoices and notes take the rate from there. All 32 live charges carry 18 already.
- Purchase bill: the rate on the vendor's paper can still be typed, 18% at most. When it is not 5 or 18, an amber line says so.
- A credit note is approved or rejected by an Admin only. Debit notes stay with the approvals tick. Someone who is not an Admin has no buttons on a credit note and does not get it in their list of things to do.
- Sizes are written 20' and 40' on tariffs, purchase rates, charge master and new invoice lines. Lines saved before keep their text; on the paper they print the new way.

## Not taken over, because a CFS has no such thing
Cut-off times, CRO, LUT, containers used again, agent notes, B/L rules.

## Database: `3918_fedrex_gst_credit_notes.sql`
A trigger on `cfs_charges`; one line in `cfs_note_before`; the top rate in `cfs_save_bill` goes from 40 to 18. No data is changed. Proof: `supabase/proofs/3918_proof.sql`.

## Going live, in order
013 to 019 first. Then SQL 3918 and the website, in either order.

## Tested
- `tests/cfs/cfs-db.sh` (forward, back, forward, rules), unit tests of tariff, purchase rates, papers and margin.
- Click-through on a built copy with made-up data (new screens, and those of 013, 014, 015 and 018 again); tsc; quick release checks.
- Not tested: live data, a real phone.

## Undo
The website before it, then `3918_undo.sql`.
