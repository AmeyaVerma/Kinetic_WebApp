# kr/040: HBL or MBL not received

Asked on 28 Dec 2026: a card and a filter for bookings whose HBL or MBL has not come yet, only when they sail in 3 days or less or have sailed. RKS and Kinetic freight.

## What changed
- Home has a card "HBL or MBL not received" for Admins and for whoever does the documents: the booking, what is missing, and when it sails or sailed. A row opens the booking's Documents.
- Bookings has the same list under View, "HBL or MBL not received", with the two columns "Not received" and "Sailing". The card and the list use one rule (`src/lib/blNotIn.ts`).
- A BL counts as received once its number is on the booking, or its draft or final copy is in Documents.
- Red from less than 2 days before the ETD, amber before that.
- Bookings on hold, and bookings with no ETD, are not listed; the card says how many there are.

## What did not change
The other lists, the morning summary and Kinetic NVOCC. Capt. Khurana's Home does not have the card. Logins that may not open Documents do not see the card or the list.

## Order
Website only. No SQL.

## Tested
- Rule test (`tests/home/blNotIn.test.mjs`).
- Opened on a local copy as an Admin and as the documents person at both companies (the card and the list agree), and as the accounts person and the MD (no card).

## Undo
Put the website back to the release before.
