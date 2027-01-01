# fr/029-storage-paid-till (Fedrex): storage paid till, and the storage extension

**Status: built, waits for approval.** Siddharth, 1 Jan 2027: "the system should automatically take the storage paid till date, and a further storage invoice takes its days from that date".

## What changed
1. "Storage paid till" per container: job order (Overview, Invoicing), DSR (screen, Excel, customer sheet, PDF; not the line sheet) and In CFS. Free days count as covered. It moves once the storage invoice is paid in full, and back when a payment is voided or the invoice cancelled. It is worked out each time, never typed or stored.
2. "+ Storage extension" on the job order: opens on the day after the last billed day (or today, if later) and bills storage only.
3. The extension's proforma and tax invoice print "Paid till" per container. A first invoice looks as before.
4. While a storage invoice is not paid in full, a second one for the same container is refused, on the screen and in the database. Change the date on the unpaid one. Other containers, and invoices without storage, go on.
5. The same storage day cannot be on two invoices; a deleted draft does not come back when its days are on another by now.
6. Storage line taken off a proforma: its days stay open for the next invoice. Before, they were never charged, and the gate-out check took them as paid.
7. Picking the date on a second proforma fills its lines; before, it stayed empty until the button was pressed.

## Shared files
`src/lib/previewReads.ts`: one more reading function on the list. RKS and Kinetic are not touched.

## Database: `3926_fedrex_storage_paid_till.sql`
Five functions, two triggers, no data changed. Proof `3926_proof.sql`, undo `3926_undo.sql`.

## Going live, in order
SQL 3926, then the website.

## Tested
`tests/cfs/cfs-db.sh` (forward, back, forward, every rule), papers test, a click-through on a built local copy (first invoice, unpaid, paid, extension, storage line removed), tsc, quick release checks. Not tested: live data.

## Known limits
A credit customer who pays later also has to pay one storage invoice before the next. Invoices saved earlier with the storage line removed keep their old date.

## Undo
The website before it, then `3926_undo.sql`.
