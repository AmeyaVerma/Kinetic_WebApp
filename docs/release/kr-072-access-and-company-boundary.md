# kr/072 Access and the company boundary

Branch `kr/072-access-and-company-boundary`. SQL 4038 (undo: 4038_undo). Status: built, waiting for approval.

## What changed

1. **Each window works in its own company.** With RKS open in one window and Kinetic or Fedrex in another, reading, saving and files follow the company shown in that window. Before, only Kinetic windows did this.
2. **Kinetic functions compare the company the same way everywhere.** Nine of them now use the stricter comparison that the rest already had.
3. **An invoice takes a party of its own company only.** A party picked from the other company's list is refused with a line that says so.
4. **"Preview as" is view only.** Every database action is refused in a preview unless it is known to only read. A line says that nothing was saved, and the button shows no tick. Signing out during a preview ends the preview first.
5. **"Preview as" shows what the person really gets.** The menu and the screens follow the person's own ticks, not their role.
6. **An enquiry's comment stays with the Admin.** It is no longer put into the booking's Notes, which the team reads. The Admin sees it under Notes, with "Copy it for the team".

## What did not change

- No staff rights change on any screen.
- Customer and agent logins.
- Invoices, bookings and settings already saved. No record is changed.
- "View as role" still shows the role, as before.

## Database changes and order

`4038_company_boundary.sql`: nine functions replaced, one check on invoices. It touches no records. It refuses to run twice.

The website and the SQL can go live in either order. Each works without the other.

Before it goes live, look for invoices whose party belongs to another company. They can still be opened and saved as they are; changing the party on one, or making a new invoice or note from it, asks for a party of its own company.

## Functions to deploy

None.

## Tested

On a masked copy, never on the live database.

- Two windows, RKS and Kinetic, with a new RKS expense: before, it was stored under Kinetic; now under RKS. An Admin and an accounts login. RKS beside Fedrex: every call of each window names its own company, and the Fedrex lists hold Fedrex rows only.
- Eight staff logins, each in each of their companies, with another company saved for the login where they have one: company, rights, a list, a save and a file upload. All correct, Fedrex included. Two people without the comment tick at RKS were refused a comment, as before.
- An invoice with its own company's party is saved, and with the other company's party is refused, at RKS and Kinetic, for three logins. An older invoice with such a party is still saved when the party is not changed.
- Preview: a purchase detail (RKS) and an expense (RKS and Kinetic) are refused with the line, and the button shows no tick. The screens that open in a preview were compared with the same person signed in: Chitra and Dhananjay at RKS, Sudarshan and Dhananjay at Kinetic. The same screens open and stay closed.
- Signing out during a preview is recorded, and signing in again works.
- The enquiry comment is not in Notes; "Copy it for the team" adds it. RKS and Kinetic freight.
- Fedrex screens opened by its Admin and by a group Admin. Customer and agent logins open their portal.
- SQL: applied, a second run refused, undone, applied again. After the undo the nine functions were the same as before.
- Tests: access, preview against the database, portal, home, subdomains, save feedback, Kinetic shell, sign-out, migrations, type check and lint. New: `tests/access/preview.test.mjs` and `tests/access/company-boundary-db.sql`.

## Not tested

- The live website and the live database.
- Mail, Zoho and other outside services.
- The live settings for shared sign-in and for the company of server functions could not be seen from here.
- Live updates (a list that refreshes by itself) still follow the company opened last. This decides when a list refreshes, not what it shows.

## Note for later work

A new database function must be put on one of two lists, reading or refused in a preview. `tests/access/preview.test.mjs` fails and says so until it is. `--write` refreshes the list.

## Undo

Website: go back to the build before this one. Database: `4038_undo.sql` puts the nine functions back exactly as they were and removes the check.
