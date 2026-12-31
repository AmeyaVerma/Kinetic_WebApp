# fr/027-bl-first (Fedrex): no proforma and no tax invoice without the BL

**Status: ready, waiting for Siddharth's yes.** Siddharth, 31 Dec 2026: "need to ensure no invoices can be made, no proforma or tax without uploading the BL, especially for Enblock shipments".

## What changed
1. A proforma or tax invoice is made only when the BL file (BL, HBL or MBL) is on the job order: DPD, Non-DPD and En-Block. The EDI file does not count, and neither does the tick "BL received" without a file.
2. The database refuses it, so no page can go round it: a new proforma, a changed one, its approval, the tax invoice, and a deleted draft that is restored.
3. The last BL on a job order cannot be removed while it has a proforma or tax invoice. Upload the right one first.
4. The screen says so before anything is typed: on the job order (Invoicing), on the new proforma (Save is off, with a link to the job order), and on a draft without its BL.
5. A proforma or tax invoice always belongs to a job order.
Payments, cancelling and deleting go on as before.

## Shared files
None. RKS and Kinetic are not touched.

## Database: `3925_fedrex_bl_first.sql`
Two triggers and three functions, no data changed. Proof `3925_proof.sql`, undo `3925_undo.sql`. On 31 Dec all four live job orders had their BL, so nothing in work is stopped.

## Going live, in order
SQL 3925, then the website.

## Tested
`tests/cfs/cfs-db.sh` (forward, back, forward, every rule; the three job types), a click-through on a built local copy (no BL, BL uploaded, BL lost), tsc, quick release checks. Not tested: live data.

## Undo
The website before it, then `3925_undo.sql`.
