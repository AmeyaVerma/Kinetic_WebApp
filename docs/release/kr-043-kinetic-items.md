# kr/043: Kinetic's Invoice items list

Asked on 28 Dec 2026: take Kinetic's item list from Zoho, delete the duplicates and sync it, so that invoices can be made.

## What changed
- Kinetic's Invoice items list, empty until now, holds the 473 items of its Zoho export: 337 on, 136 off.
- Off, with the reason on the item: 31 duplicates (the same charge entered twice; the kept item covers sales and purchase where either did) and 105 office or household items or items inactive in Zoho.
- Every item keeps its Zoho number. When Kinetic's Zoho is connected, its sync finds the same items, adds new ones, and does not switch the left-out ones on again (SQL 4019).
- GST is as on RKS's list: ocean freight 5, else 18. Where Zoho has another rate, the page shows it. No default rates are loaded.

## What did not change
RKS's list and Fedrex. Nothing in Zoho itself: Kinetic's Zoho is not connected. The setting "charges only from the list" stays off.

## Order
SQL 4019 only. No website part.

## Tested
- The file reads the 448 items shared with RKS from its list and stops unless the result is the approved one (md5). Loaded twice (the second is refused), undo gives the same database.
- `tests/kinetic/invoice-items-db.sql`: no name twice, the sync leaves the left-out items off, a new Zoho item comes in, RKS's rows are the same.
- Opened on a local copy: the accounts person picks items on a Kinetic sales invoice.

## Undo
`4019_undo.sql`. It stops when an item is already used.
