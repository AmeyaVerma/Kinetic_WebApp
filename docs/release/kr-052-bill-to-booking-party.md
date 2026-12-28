# kr/052: Bill to starts with the booking party, also when it is not in the parties list

Asked on 28 Dec 2026 by Siddharth, after Accounts still had to pick the customer on a Kinetic booking: the booking name is the default for Bill to at RKS and Kinetic, and it can be changed.

## Why
kr/046 filled Bill to from the parties list only. On many Kinetic NVOCC bookings the booking party is typed text that is not in the list, so the box stayed empty.

## What changed (RKS and Kinetic, new sales invoices)
- The booking party's name always stands in Bill to.
- When it is not in the parties list, a small form under the box adds it: a company abroad needs its country, one in India its GSTIN. After that it is billed like any other party.
- "Private Limited" and "Pvt Ltd" count as the same name.
- When the list holds the name twice, the page says so and asks which one.
- When the booking has no booking party, the page says so.
- Invoicing page: picking another booking changes Bill to with it, unless a customer was picked by hand.

## What did not change
An invoice is still saved only on a party of the list. Rights, tax, saved invoices, credit and debit notes, Fedrex. No database change.

## Tested
Local copy as Accounts and Admin: name in the list, written another way, twice in the list, not in the list (added, then changed), no party; RKS and Kinetic freight.

## Undo
Website back to the release before.
