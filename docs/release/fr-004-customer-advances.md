# fr/004-customer-advances (Fedrex Terminals only)

Status: LIVE, 27 Dec 2026, approved by Siddharth. SQL 3908 ran first, then the website.

## What changed
1. **Advances and deposits**: new tab in Sales invoices, also under "+ New". Money a customer pays before there is an invoice gets its own number (FAD/26-27/0001) and a receipt PDF. It is tied to its bank line, or a payment advice is attached (cash: the receipt number).
2. **Bank page**: button "Advance" on a money-in line that is still open. The amount, date and UTR come from the line, the customer too when the name stands in it. A bank line can carry invoices and an advance together, never more than its amount.
3. **Paid panel of a sales invoice**: "This customer has money with us" lists what is left; "Use" pays the invoice from it, in full or in part.
4. **Give back**: a refund with its own number (FRF/26-27/0001), voucher and bank line. It records money already sent; nothing here moves money.
5. **Void** with a reason; an advance that is used, or partly given back, cannot be voided first. A cancelled invoice puts its money back on the advance.
6. Finance page: "Customer advances and deposits in hand".
7. Masters: when two customers are made one, the advances go along. A customer with an advance is made inactive, not deleted.

An advance pays only invoices billed to the same customer.

Kinetic and RKS: no shared page or function changed. `package.json` only runs one more test in `npm run check`.

## Order
1. SQL `3908_fedrex_customer_advances.sql`, then `supabase/proofs/3908_proof.sql` (every row true).
2. Website (merge to main). No server function.

## Tested
`npm run test:release` with main (Kin/Rks 011) in the branch: 104 of 104. GitHub tests: passed on edebe739.
Database rules forward, back and forward (`tests/cfs/cfs-db.sh`): numbers, same customer only, never more than what is left, bank line never over its amount, void, refund, merge of two customers, rights. Sums and the customer guess: `tests/cfs/advances.test.mjs`. Clicked through on a local copy: advance from a bank line, form with gaps, deposit with a payment advice, proforma paid from the advance, receipt PDF, refund and its voucher, void, bank page, Finance; the list and the form also at phone width.

## Not tested
A real login on the live site.

## Open points
- May a deposit kept by a CHA pay invoices billed to its importers? (Sandesh)
- GST on advances for services: the accountant decides. The receipt says it is not a tax invoice, and no GST is worked out on it.
- Other billing / incentive bills are not in this branch.

## Undo
Website: revert the merge commit. SQL: `3908_undo.sql`; it stops while any advance is recorded, so that no money record is lost.
