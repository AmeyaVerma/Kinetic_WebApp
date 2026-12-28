# kr/046: Bill to starts with the booking party

Asked on 28 Dec 2026: "when we make a new invoice we are told to choose a "bill to" party, it should be the booking party by default and then we can edit it if we want".

## Why it was empty
Bill to was filled in only when the booking party is linked to the parties list. All freight bookings of RKS and Kinetic are linked; half of Kinetic's NVOCC bookings hold the party as typed text.

## What changed
- A new sales invoice on such a booking finds the party by its name (capitals, dots, commas and brackets do not count) and fills it in. It can be changed as before.
- When no party has that name, a line under Bill to says which booking party is missing from the list. When more than one has it, nothing is guessed.

## What did not change
No booking and no party is changed. Notes and purchase invoices. Fedrex.

## Order
Website only. No SQL.

## Tested
Name test, type check, build, opened on a local copy: a typed party that is in the list is filled in; one that is not is named.

## Undo
Put the website back to the release before.
