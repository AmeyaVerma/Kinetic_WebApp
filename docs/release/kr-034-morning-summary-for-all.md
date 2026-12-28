# kr/034: a morning summary for each person, no warning triangle

Asked on 28 Dec 2026. RKS and Kinetic; Fedrex has no morning summary and is not touched. Not approved to go live yet.

## What changed
- The red triangle with the count is gone from the top bar.
- What it listed is in the morning summary (My to-do, Morning summary), and each person gets their own, made just before 8:00 AM Monday to Saturday:
  Dhananjay Containers and Sailing and arriving; Chitra Documents and delivery orders; Sudarshan Accounts; Siddharth and Ameya every department.
- "Rates and approvals" (statements to agents, KYC, close requests) is for Admins only. Kinetic's agent statements moved there from Accounts, because staff cannot open that page.
- "This is fine" takes a line off the own list only. Nobody can read another person's list.
- Opened later in the day, the list checks itself again when the last check is over 30 minutes old.
- The Warnings tile on the Operations home shows the person's own morning summary.
- The weekly check stays with its one reader.

## Not carried over
- Bookings on hold: the triangle listed them, the summary leaves them out.
- "Snooze 7 days": "This is fine" does that work.

## Order
1. SQL 4015 (safe with the old website). 2. The website.

## Tested
- `tests/morning/all-readers-db.sql` (rights, own departments, own ticks, second run, weekly check), `kl-morning-db.sql`, `final-place-db.sql`; undo gives the database back exactly; a second run is refused.
- On a local copy as Chitra, Sudarshan, Dhananjay, Siddharth and Ameya at both companies: every kind of line opens a page the person may see.

## Undo
Website back first, then `4015_undo.sql`. The other people's summaries go; Siddharth's stay.
