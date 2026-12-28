# kr/055: a Home card for the IGM to be filed

Asked on 28 Dec 2026. Siddharth: a card for NVOCC imports arriving within 4 days or arrived, with the IGM not filed.

## What changed
- Kinetic Home, "Due before arrival": NVOCC imports arriving in 4 days or less, or arrived, without an IGM. Amber at 4 to 2 days, red from 1 day.
- Bookings with no ETA are counted in one line, since nobody can say when they are due.
- For Admins and whoever does the documents.
- The step "IGM filed by the surveyor" was there already. Typing the IGM number on the booking now counts it as done, and the booking leaves the card.

## What did not change
Cross trades and exports are not listed. RKS, Fedrex, freight.

## Order
Website only.

## Tested
Rule test (tests/home/igmDue), local copy as Admin with sample ETAs.

## Undo
Website back to the release before.
