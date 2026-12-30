# kr/073: lost connection, double saves, lost typing, failed reads

From the full test of 28 Dec 2026. RKS and Kinetic; the shared parts (date box, windows, sign-in line) are the same at Fedrex.

## What changed
- New booking (RKS), New NVOCC booking and New proforma: when the connection drops while saving, the form asks the database once more by itself. If there is still no answer it says "We could not confirm the save. When the connection is back, press Save again: it will not be made twice." The second press opens the booking or invoice already made.
- A proforma saved again after such a drop no longer says "Somebody else saved this invoice". When somebody else did save it, it still says so.
- One question before typed changes are lost: menu, search, the browser's Back and the company switch. On a booking in Edit (RKS and NVOCC), Our tariff, Terminal tariff, and the forms with a save bar. Changing tabs of the booking being edited does not ask.
- Add expense, Add enquiry and Record payment ask before Esc, the cross or Cancel throws away what was typed. Untouched, they close at once.
- A list that could not be read says "could not be read just now", with Try again. It also tries again by itself every 20 seconds. It never says "none yet" or 0. Invoicing, Purchases, Payables, the booking's Invoicing tab, NVOCC bookings, BL and manifest, and the booking page.
- A date that does not exist is refused at the box, also when typed as year-month-day. Save on a booking stops at that box.
- A sign-in that ends by itself says "You were signed out. Sign in to go on." The start is still Home; one line offers "Open that page".
- The approval counts are read once and shared by the menu and the cards.

## What did not change
Who may see or do what, booking and invoice numbers, amounts, approvals. No question on a normal save.

## Database changes and order
1. `4039_save_once.sql`: a list of form keys (`form_saves`) and two functions, `save_invoice_once` and `rks_new_booking_once`, that call today's `save_invoice` and `rks_new_booking`. Those two are not changed, so a later version of them keeps working.
2. Then the website. In the other order the website works as today, without the protection for RKS bookings and proformas, until the file is run.

## Functions to deploy
None.

## Tested
- Local copy in a browser, as an Admin of both companies, the Accounts, Documents and Operations logins, and the Kinetic Admin with the short menu: the answer of a save dropped once and twice; Save pressed again, also with a changed text; a real save by somebody else; the website without the database file; every question above answered with stay, and the main ones with leave; reads made to fail and then work again; a refused sign-in.
- Database: applied, second run refused, undone, applied again; the same key gives one booking and one invoice; keys are not visible to another person or company (tests/network/save-once-db.sh).
- Rule tests: tests/network/save-once, tests/ui/leave-guard, tests/ui/date-input, tests/savefeedback, tests/health. Type check and build.

## Not tested
- Fedrex screens, a phone, Safari and Firefox.
- A real network drop; the drop was made by cutting the answer in the test browser.

## Not covered
- The older freight form at Kinetic, Clone booking, and invoices made from Agent rates or an agent's statement: a second press after a drop can still make a second one there.
- What was typed when a sign-in ends by itself is not kept.

## Undo
Website back to the release before, then `4039_undo.sql`. Bookings and invoices stay.
