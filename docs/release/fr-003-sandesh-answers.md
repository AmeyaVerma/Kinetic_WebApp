# fr/003-sandesh-answers (Fedrex Terminals only)

Status: LIVE, 27 Dec 2026, approved by Siddharth. SQL 3907 and the standard rates ran first, then the website. Built from the answers of Sandesh sir (27 Dec 2026).

## What changed
1. **Tariffs**: free days, then one storage rate per day or rates by day slab, 20 ft and 40 ft apart. "Edit rates" corrects a tariff, "New version" starts new rates on a day. A size with no rate is no longer priced with the other size's rate.
2. **Charges**: a standard rate for 20 and 40 ft in the charge master, used when the customer's tariff has none. No charge is mandatory; every line can be removed.
3. **Proforma**: an expected delivery date, storage is counted up to it. It must be approved before the PDF opens or the tax invoice is issued (Approvals page, Home, "To approve" in Sales invoices). Switch in Settings. Mixed sizes print one line per size.
4. **Second invoice**: made from the same job order, it holds only the later storage days and any scan or examination not billed yet. CFS OUT is stopped until the extra days are billed and paid.
5. **CFS IN**: a form with port out date, free days, trailer number and condition of the container. A box to be scanned shows the trailer it came on.
6. **Notices** at 30, 60 and 90 days: one letter to the importer, one to the line, marked as sent. The wording is ours.
7. **DSR**: line, port out and CFS OUT, a filter by line and a sheet for one line.
8. **Lifecycle** in the order Sandesh gave: receipt, NOC, CFS OUT, purchase invoice, empty return, other billing (optional), bill payment, job close.
9. Number series start at 0001 per CFS; credit and debit notes FCN and FDN; terminal NSDT; DRT code INNSA1CON1.
10. A box with no free days typed says "not set", not "over".

Kinetic and RKS: no shared file or function changed.

## Order
1. SQL `3907_fedrex_sandesh_answers.sql`, then `supabase/proofs/3907_proof.sql` (every row true).
2. The standard rates for examination, scanning and weighment, by one SQL block kept out of this public repository (Fedrex Dev holds it).
3. Website (merge to main). No server function.

Proformas that are drafts on the day need an approval before they can be sent or issued.

## Tested
Rates, slabs, second invoice and step order (`tests/cfs/tariff.test.mjs`, made-up rates); database rules forward, back and forward (`tests/cfs/cfs-db.sh`); `npm run test:release`: 102 of 103, the one being the record of Fedrex's own files, `tests/release/fedrex.json`, since a file was still edited during the run; renewed after that and then passed. Only files of the CFS app are in it. Clicked through on a local copy, computer and phone width: tariff edit and new version, proforma with 20 and 40 ft, delivery date moved, sent back, approved, second invoice, CFS IN with trailer and condition, 30 day notice made and marked as sent, customs, DSR, lifecycle, settings.

## Not tested
A real login on the live site. The notice wording by anyone at Fedrex.

## Not in this branch
Customer deposits and advances, and other billing / incentive bills: planned as fr/004.

## Waiting for Sandesh
Storage slabs per customer, the DRT tariff and DRT buying rates, the wording of the notices, what "other billing / incentive bills" holds.

## Undo
Website: revert the merge commit. SQL: `3907_undo.sql` puts the old functions, number patterns and free days back. A column or table with something typed in it stays and does no harm.
