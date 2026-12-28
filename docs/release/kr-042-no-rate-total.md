# kr/042: "Rate total (USD eq.)" box removed

Asked on 28 Dec 2026: the box "Rate total (USD eq.)" on a booking's Invoicing tab is not needed.

## What changed
- The box is gone from the Invoicing tab. The dollar rate it read only for that total is no longer read there.

## What did not change
The charge sheet under it, its lines, and prefilling an invoice from it. Freight bookings and Fedrex never had the box.

## Order
Website only. No SQL.

## Tested
- Type check, build, opened on a local copy as an Admin: no box, the charge sheet is there, no errors.

## Undo
Put the website back to the release before.
