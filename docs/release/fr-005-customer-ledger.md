# fr/005-customer-ledger (Fedrex Terminals only)

Status: LIVE, 27 Dec 2026, approved by Siddharth. No SQL, no server function.

## What changed
1. **Ledger** in the customer master (Masters, Customers, open a customer, Ledger; in place of "Invoices and statement"): what the customer owes, the credit free to use, and the net.
2. Every tax invoice, credit and debit note, payment, TDS, advance, deposit and refund with a running balance, for any period. Excel, PDF and a "Statement of account" in the Fedrex design.
3. An advance is a credit on the day the money came in; an invoice paid from it adds no second credit. A proforma is no debt; money paid on it is shown apart from the free credit. Money on a cancelled invoice stays the customer's.
4. Customers made one: the invoices under the old name are in the ledger too.
5. The detail of an advance links to the customer's ledger.

The running balance uses the RKS ledger maths (`src/lib/partyLedger.ts`), not changed. Kinetic and RKS: nothing changed. `package.json` only runs one more test in `npm run check`.

## Order
Website only (merge to main).

## Tested
`npm run test:release`: 105 of 105. GitHub tests: passed. `tests/cfs/customer-ledger.test.mjs`: the lines add up to the figures on top in every case. Clicked through on a local copy, also at phone width: advance, proforma paid from it, refund, ledger, statement PDF, merged customer, vendor bills tab.

## Not tested
A real login on the live site. A ledger with an issued tax invoice was checked by the test file, not on screen.

## Undo
Revert the merge commit.
