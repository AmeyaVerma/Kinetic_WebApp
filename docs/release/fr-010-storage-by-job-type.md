# fr/010: storage tables by kind of job order, and storage multiples

**Status: LIVE, 28 Dec 2026, approved by Siddharth ("yes, take fedrex 010 live").** Fedrex only. No shared file is changed.

## What changed
- A storage table can be made for every DPD, Non-DPD or En-Block job order (Masters and tariffs, Tariffs, New tariff, "For"). It is used when the customer's own tariff has no storage rate. Handling and the other charges still come from the customer's tariff.
- Free days then: the table's, or the customer's if their tariff covers that kind of job order and gives more. The database fills them the same way at CFS IN.
- Storage multiples now count: ODC, FR and OT, and Reefer, HAZ and Tank. They were on the tariffs but never used. The multiple is on the 20 ft rate, for a 40 ft box too, and never gives less than the ordinary rate. They can be changed on the tariff form.
- Days that a table gives free (rate 0) are no longer an invoice line.
- The invoice says when storage comes from such a table, and when a special box has no multiple on its tariff.

## Order
1. SQL `3911_fedrex_storage_by_job_type.sql`, then `supabase/proofs/3911_proof.sql` (all true).
2. The website.
3. Enter the two tables Siddharth sent (Import DPD, En-Block) and the ODC multiple of the two new customer tariffs. The rates are not in this repo.

The website must not go before the SQL: it reads the new column.

## Tested
- `tests/cfs/cfs-db.sh`: files forward, back and forward, and the rules (who gets which free days, one running table per kind, no customer on it).
- `tests/cfs/tariff.test.mjs`: which table is used, the multiples, no line at rate 0.
- Click-through on a local copy: table made, slabs and multiple saved, invoice drafted for a 20 ft and a 40 ft ODC box.

- `npm run test:release -- --quick`: 112 of 112.

## Not tested
- On a phone.

## Undo
Put the website back first, then `3911_undo.sql`. Tables already entered stay in the list and are not read by any invoice.
