# claude/compassionate-darwin-roc6f3 (ERP Functionalities session)

## 26 Dec 2026: rounds one and two together

**NOT READY. Do not merge, do not run the database files, do not deploy.** Two things are still missing:
1. The signature part (our signature on a Kinetic House BL once an Admin approves it: files 3720 and 3721 and the function `sign-document`) is not joined yet. After it is joined, the whole check command and the rehearsal below are run again.
2. The owner's yes.

This entry replaces the earlier ones. Nothing in it is live, except the Kinetic BL backside of commit `6ac4c3c4`, which was live before the release rule (undo: revert that commit).

### What changed

Kinetic
- BL maker with an Admin's approval, release rules for BL and DO, stages and free days of every container, port invoices, agent agreements and the monthly SOA, two-page BL backside.
- Finance reads NVOCC bookings: one figure of what customers owe, one list of what is still to invoice, profit per booking (Admins only), rates missing, line invoices, bill types, credit and debit notes, payment checks, history of money and containers, the issued copy of each invoice kept.
- Home, My work, booking at a glance, booking lists, enquiries, free days, Delivery orders, Documents, Customer summary, the MD view and the page Everything, by person.
- Rights of the staff by set, portal roles, salaries, weekly check, morning summary, phone alerts by job.
- Records are hidden with a reason instead of deleted, and can be put back.
- A cross trade asks for no local invoice in India, neither for the invoice nor for the BL and DO.

RKS and Kinetic
- Office expenses, MIS tab in the Company report, local charges with rate warnings, cash limit, list of payments without a bank line, customs hold, privacy page.
- Lists, pickers and pop-ups by keyboard, names for screen readers, a visible focus ring. No design change.

RKS and Fedrex
- Stay as they are, except the points above that name RKS and the security corrections of 3735. What those change at RKS:
  - staff no longer read the totals of old quotes and quotations, the full copy kept of a reused booking, or the quoted sell of a booking. The card "Sell price against the quote" is therefore for Admins only. No booking has a quoted sell today, so nobody loses a figure now.
  - a portal login of a customer with the role Viewer or Operations gets no account statement; Admin and Accounts do.
  - two functions can no longer be called directly (no screen calls them).

Corrected after four people tried to break the joined work (files 3734 to 3739, and 3580, 3600, 3602, 3626, 3629, 3675, 3682, 3700 in place)
- Doors that stood open to a signed-in person or an outside login are closed (3735).
- The undo files no longer throw away what people typed on Office expenses and Local charges.
- The long lists are quick with ten times the bookings (3736).
- A VGM declared on the booking counts for the container, a container stands where its trip ended, containers of a merged depot go along with it, and a CRO issued again has its own number (3737).
- A booking that cannot close says what is really missing; Home, the list, My work and the booking page ask for the same next step; ticking Close shipment closes a Kinetic freight booking; the same payment reference twice on one invoice asks why (3738).
- Company report, MIS and MD Home have an NVOCC booking at the same stage as every other page. The month's margin takes off empty moves. Customer summary opens on all customers. Finance says that it leaves out the invoices of the old ERP and that bills are not known while Zoho is not connected. Everything counts NVOCC delivery orders (3739 and screens).

Corrected at the last reading (3561, 3571 and 3737 in place, and screens)
- "Make freight invoice", "Make local invoice" and the detention line of My work open that kind of invoice; the detention lines are filled in. Before, a freight invoice opened as a local one and the detention invoice was empty.
- The container of a closed import stands at NHAVA SHEVA, the name the fleet uses. New bookings write the port as "Jawaharlal Nehru (Nhava Sheva)", which would have made a second port.
- The CRO form shows the number and version that the database gives.
- The container clock is a quarter quicker, with the same answers.
- Finance: the fourth stop of the route card stands in its row, as at RKS.

### Database

- Files: `supabase/migrations/3500` to `3739`, 119 files, each with its own undo file. None has run on the live project. (3720 and 3721 come with the signature part.)
- Order: the file number. Each file is one transaction. A second run of a file stops by itself and changes nothing.
- Who runs them: the usual role. **3521, 3580 and 3675 change rules on the file storage (`storage.objects`), so they need the role that owns the storage tables.** The same is expected for 3720. Check this before starting; if that role is not at hand, stop.
- Before starting: a fresh backup, and pause the frequent jobs `bl-auto-check`, `push-run` and `ops-alerts`; switch them on again after. On 25 Dec they locked against the release (two failed runs, no harm).
- Files that switch things on: 3637, 3659, 3699, 3710. They may be held back, together with 3693, until the new screens are live, and then run last. That order was rehearsed and gives the same database.
- 3693 closes the old way of removing a line. Run it only when the new screens are live.
- After the last file run `analyze`, or the first weekly check is slow.

Order of the release
1. Function `sign-document` (`index.ts` and `approval.ts`), once the signature part is joined.
2. The database files.
3. The website, straight after. Database and website belong together.
4. The switch files and 3693, if they were held back.

### Functions to deploy

None from this entry. `sign-document` comes with the signature part.

### Data to put in

- After 3501 and before the first run of the job `kl-mto-remind` (03:37 UTC): Kinetic's MTO certificate valid until 31/07/2027 and MTO insurance until 20/08/2027, in Company settings. Without them the job writes a reminder for missing dates.
- Everything else is typed by the staff on the screens: agent agreements, local charges, free-day standards, office expenses, salaries, sell rates and slot costs.

### What pages left open from before do

- They cannot remove a line until they are reloaded (3693).
- They show no "Previous use" for a reused booking until they are reloaded (3735).
- The Company report of an old page works out NVOCC stages from the dates, as before, until it is reloaded.
- Nothing is saved wrongly by an old page; it is refused or shown as before.

### Tested, on local copies only

- All 119 files on a fresh copy of the live structure and data; each refuses a second run; all undone in reverse. After that every function, its rights, every policy and every trigger is as before (3,202 compared). Only the new tables, columns and indexes stay, with the history triggers and two read rules on the new tables.
- `node scripts/test-release.mjs --db <copy> --old <copy before>`: GREEN, all 113 passed (types, lint, build, offline suites, database suites, Fedrex the same).
- RKS and Fedrex: their answers from the database before and after. Fedrex: all the same. RKS: about 18,000 answers; the differences are new fields and settings of this work, and the two functions named above.
- The changed figure pages and the Homes on screen at 1440 and 390 wide, as an Admin, the MD view and the three staff roles. Twelve Kinetic pages in dark mode, fifteen RKS pages on a phone.
- On screen from start to close: one NVOCC export, one NVOCC import with detention, and the closing of one freight import. Each closed booking asks for nothing more.
- 320 NVOCC bookings, half of the containers with a running clock: every list under 2 seconds.
- The nine cross trades of today: no local invoice asked for, by the invoice list, the closing or the BL and DO rule. Every other booking answers as before.

### Not tested

- The live database, live logins and the suites `tests/smoke`, `tests/roles`, `tests/booking/readback.mjs`: for Release & QA after the release.
- Signing with a PIN, real files in storage, WhatsApp, e-mail, Zoho and bank with Kinetic's own account, alerts on a real phone.
- A debit note on screen (the credit note was made; both use the same code), and two people working in one booking on screen (tested in the database only).
- The rehearsal with the signature part.

### Undo

- Website: go back to the deployment before.
- Database: the undo files in reverse number order, 3739 first, 3500 last. Do not skip any: 3734 only after 3735 to 3739 are undone.
- What people typed stays in its tables and is shown again when the files are run again.
- Not taken back: containers moved out of merged depots (3737), release types that were set, and VGM figures copied to the containers.
- Boxes ticked by hand on Permissions for Office expenses and Local charges must be ticked again after an undo and a new run.
- Run the undo and the website together, or pages ask for functions that are gone.

### Waits for a person

- Connect Kinetic's own Zoho and bank.
- The accountant's word on the SAC codes and GST rates of the local charges.
- The words of the privacy page are a draft.
- The list of 40 lifecycle phases set by hand (3681) is to be looked over.
- On GitHub: make the test run a condition for `main`.
- Who hears the down alert, and how.
- Smaller decisions of the owner are listed in the session's report: who may see line invoices with amounts and repair costs, who may change sailing dates, and four older RKS figures that count differently on two pages.
