# fr/026-clean-papers (Fedrex): clean proforma and invoice, free and paid days, no free days for En-Block

**Status: LIVE, 31 Dec 2026, together with 025.** Siddharth, 31 Dec 2026, with photos of a proforma.

## What changed on the proforma and the tax invoice
1. No office note under a charge ("standard rate, not in the tariff", "Per TEU: ..."). The charge and its amount are the same; our own form still shows the note while the charges are drafted.
2. Containers: "Gate in", "Storage upto", "Free days" and "Paid days"; "Storage from" and "Days" are gone. Paid days are the days after the free days that this invoice charges. The day also stands in the terms ("Storage is charged up to 31/12/2026").
   On the form the date box is now named "Storage upto (expected delivery date, can be a future date)". A future date worked before too: storage days, paid days and the total follow it, up to a year ahead.
3. Gone: "Proforma: the tax invoice follows once it is issued", "Not a tax invoice, for payment", "Please quote ... with every payment", the Udyam term, the registered office in the heading.
4. The registered address is the last term: "GST registered address: ...".
5. Head office on every Fedrex paper: without "opp. Gundecha Enclave", PIN 400076 (it printed 400072).

## En-Block: 0 free days
Whatever the customer's tariff says, at every CFS, also when a number is typed at CFS IN and when the type of a job order is changed later (then the boxes still inside get the free days of the new type and a draft proforma asks to be worked out again).

## Shared files
None. The PDF template shared with RKS is not changed. RKS and Kinetic are not touched.

## Database
- `3924_fedrex_free_paid_days.sql`: `cfs_invoice_containers` gets `free_days` and `paid_days`; `cfs_save_invoice`, `_cfs_free_days`, `cfs_container_before` get one piece each and it stops if they are not as expected; new trigger `cfs_jo_type_free_days`. Proof `3924_proof.sql`, undo `3924_undo.sql`.
- `supabase/data/3924_fedrex_address.sql`: the two saved address texts of Fedrex; stops if either is not as it was on 31 Dec. Undo beside it.

## Going live, in order
SQL 3924, the address file, then the website. Independent of fr/025-finance; whichever goes second takes in main and renews `tests/release/fedrex.json`, `tests/cfs/cfs-db.sh` and `docs/BRANCHES.md`.

## Tested
`tests/cfs/cfs-db.sh` (forward, back, forward, every rule), papers and tariff tests, both address files forward and back on a local copy, tsc, quick release checks; a DPD and an En-Block proforma made in the browser on a built copy and their PDFs read. The tariff test that gave En-Block 10 free days now asks for 0: the rule changed. Not tested: live data, a printed paper.

## Undo
The website before it, `3924_fedrex_address_undo.sql`, then `3924_undo.sql`.
