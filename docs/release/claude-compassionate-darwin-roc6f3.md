# claude/compassionate-darwin-roc6f3 (ERP Functionalities session)

## 26 Dec 2026: rounds one and two together

**State: built and tested on local copies. It waits for two things: the owner's yes, and Release & QA. Until then: do not merge, do not run the database files, do not deploy.**

This entry replaces the earlier ones. Nothing in it is live, except the Kinetic BL backside of commit `6ac4c3c4`, which was live before the release rule (undo: revert that commit).

### What changed

Kinetic
- BL maker with an Admin's approval. BL approvals have their own screen that looks and works like Invoice approvals, under Finance. One Admin approves.
- When an Admin approves a House BL, our signature goes on it by itself. The signed file is given out only once the BL is issued. The surrender stamp, amended copies and BLs issued before the release still need the PIN.
- SI from the customer in the BL maker: PDF, scan, Word or Excel, beside the BL, with the differences listed. It blocks nothing.
- Release rules for BL and DO, stages and free days of every container, port invoices, agent agreements and the monthly SOA, two-page BL backside.
- Finance reads NVOCC bookings: one figure of what customers owe, one list of what is still to invoice, profit per booking (Admins only), rates missing, line invoices, bill types, credit and debit notes, payment checks, history of money and containers, the issued copy of each invoice kept.
- Home, My work, booking at a glance, booking lists, enquiries, free days, Delivery orders, Documents, Customer summary, the MD view and the page Everything, by person.
- Rights of the staff by set, portal roles, salaries, weekly check, morning summary, phone alerts by job.
- A cross trade asks for no local invoice in India: not on the lists, not for the BL and DO, not in the BL maker or the BL approval.

RKS and Kinetic
- Office expenses, MIS tab in the Company report, local charges with rate warnings, cash limit, list of payments without a bank line, customs hold, privacy page.
- Rate lines, containers of a booking and extras of an agent SOA are taken off with a reason instead of deleted, and can be put back (3692, 3693). A direct delete is refused with "Reload the page".
- Vendor bills, their lines, payments, bank matches, rebate notes and money files keep a full history: who, when, before and after (3668). Admins read it.
- A date typed without slashes is taken: 05012027 is 05/01/2027. What is not a date is said in words under the box, and a new booking does not go on until it is put right.
- Lists, pickers and pop-ups by keyboard, names for screen readers, a visible focus ring. No design change.

RKS and Fedrex
- Stay as they are, except the points above that name RKS and the security corrections of 3735. What those change at RKS:
  - staff no longer read the totals of old quotes and quotations, the full copy kept of a reused booking, or the quoted sell of a booking. The card "Sell price against the quote" is therefore for Admins only. No booking has a quoted sell today, so nobody loses a figure now.
  - a portal login of a customer with the role Viewer or Operations gets no account statement; Admin and Accounts do.
  - two functions can no longer be called directly (no screen calls them).
- RKS: an Admin can delete a Tax Invoice only on the day it was made and only if it was never sent: by mail or WhatsApp, to the portal, to Zoho, or ticked as given to the customer (3667). After that it needs a Credit Note. Before, any Tax Invoice that was not in Zoho could be deleted.
- 3752 closes a door at all three companies: a signed-in person could write a request into the approvals that was "Approved" already, with any name as the one who decided. A request now starts as waiting, nothing of a decided one changes any more, who asked stays, and the real name goes on the decision. The pages work as before.
- 3755, all three companies: the check before approval says it when a local invoice bills ocean freight, or when the ocean freight of the booking is on another invoice already. At RKS and Kinetic the proforma then goes for approval only with a written reason, like everything else this check finds; the page shows the box for it. So a second invoice with ocean freight on one RKS booking needs a reason from now on.
- 3756, RKS and Kinetic: the remarks about local charges ("last time this customer paid less") hold nothing back. Only a rate under the agreed one asks for its reason.
- On screen at RKS too: a new invoice starts as Local, without the freight line, when the freight is billed already, and choosing Local takes the prefilled freight line out unless somebody typed on it (choosing Freight brings it back); My work says "Freight invoice is made: tick it once it is sent" when only the tick is missing; the Company report no longer counts a BL or DO as pending when every container of the booking is back.

Corrected while testing (3734 to 3739, 3750 to 3756 and some earlier files in place)
- Doors that stood open to a signed-in person or an outside login are closed (3735).
- The long lists are quick with ten times the bookings, and the container clock is a quarter quicker (3736, 3561, 3571).
- Containers: a declared VGM counts, a container stands where its trip ended, a CRO issued again has its own number (3737). Messages say where a container is in plain words (3750).
- Home, the list, My work and the booking page ask for the same next step, and a booking that cannot close says what is missing (3738). A Kinetic booking closed without its invoice says so on its own page, as the list of Accounts does (3751).
- Company report, MIS and MD Home have an NVOCC booking at the same stage as every other page (3739).
- The agent's account charges a per BL charge and a per BL commission for every House BL, as the local invoice does; once one is issued, a draft that is left over is not charged. A booking does not close while an agent still owes us for it; an agent with nothing to settle holds it only while the month runs. Only an Admin ticks "Agent SOA for the month" (3753). An export with two House BLs is "BL released" only when both are out. A cross trade needs no Indian shipping bill for its Tax Invoice (3754).
- One answer on every page: VGM, CRO, sent back BLs, what a proforma waits for, "Zoho is not connected" instead of "All in Zoho", sailed and arrived in the right tense, old sailed bookings stay on the Home list (3754 and the screens).

### Database

- Files: `supabase/migrations/3500` to `3758`, 133 files, each with its own undo file. None has run on the live project.
- Order: the file number. Each file is one transaction. A second run of a file stops by itself and changes nothing.
- Who runs them: the usual role. **3521, 3580, 3675 and 3720 change rules on the file storage (`storage.objects`), so they need the role that owns the storage tables.** The SI files use the storage rules of the booking documents and need nothing new. Check this before starting; if that role is not at hand, stop.
- Before starting: a fresh backup, and pause the frequent jobs `bl-auto-check`, `push-run` and `ops-alerts`; switch them on again after. On 25 Dec they locked against the release (two failed runs, no harm).
- Files that switch things on: 3637, 3659, 3758, 3699, 3710, 3721, 3749. Hold them back, with 3693, until the new screens are live, and run them last, 3693 at the very end. Plain number order gives the same database; both were rehearsed.
- 3693 closes the old way of removing a line. Run it only when the new screens are live.
- After the last file run `analyze`, or the first weekly check is slow.

Order of the release
1. Function `sign-document`, both files: `index.ts` and `approval.ts`. It works with the site and the database of today.
2. The database files in number order, without 3637, 3659, 3693, 3699, 3710, 3721, 3749 and 3758.
3. The MTO dates (see "Data to put in").
4. The website, straight after. Database and website belong together.
5. The switches: 3637, 3659, 3758, 3699, 3710, 3721, 3749. Then 3693. Then `analyze`.
6. Switch the paused jobs on again. Approve one BL, issue it and look at the signed file.

### Functions to deploy

Only `sign-document` (`supabase/functions/sign-document/index.ts` and `approval.ts`), first of all. The BL reader files under `_shared` changed by two words without any effect: no deploy needed.

### Switches

Rows of Kinetic in `kl_settings`. Each can be turned off alone, by its undo file:
- 3721 `bl_auto_sign`: the signature by itself. Off: the PIN, as today.
- 3749 `bl_approval_screen` and `bl_si_compare`: BL approvals on their own screen, and the SI beside the BL. Off: BLs wait on the Approvals page, as today.
- 3758: 13 switches of payments, bills and papers (among them cash limit, payment checks, a purchase bill entered once, bill types, file rules and the BL check). They were in 3679 and would have been on while the old site was still live, so they have their own file now.
- 3637, 3659, 3699, 3710: the switches of each part of the work.
- Stay off until the owner or a connection asks for them: `nv_freight_certificate`, `nv_icd_no_cfs`, `zoho_open_list`.

### Data to put in

- After 3501 and before the first run of the job `kl-mto-remind` (03:37 UTC): Kinetic's MTO certificate valid until 31/07/2027 and MTO insurance until 20/08/2027, in Company settings. Without them the job writes a reminder for missing dates.
- Kinetic's signature and stamp pictures, colour and grey, are already uploaded in Company settings (looked at on 26 Dec, reading only). Without the grey one an Original is not signed.
- Everything else is typed by the staff on the screens: agent agreements, local charges, free-day standards, office expenses, salaries, sell rates and slot costs.

### What pages left open from before do

- They cannot remove a line until they are reloaded (3693).
- Approving a BL there puts no signature on; the BL then shows an Admin the button "Put our signature on".
- They show no "Previous use" for a reused booking until they are reloaded (3735).
- The Company report of an old page works out NVOCC stages from the dates, as before, until it is reloaded.
- Between step 2 and step 4, and on every page that was not reloaded, these are refused with a sentence that says why. Keep that time short, best in the evening.
  - Kinetic: an Original, Surrender, Seaway or Express BL is not issued without an Admin's approval, and the old page has no button to ask for it. Any other BL than a Draft needs its on board date. The text of an issued BL is locked.
  - Kinetic: "DO released" is not ticked while a paper is missing. Only an Admin ticks Close, and a booking without a container does not close. The status of a booking is not typed. A container date in the future is refused. Only an Admin takes a container off a freight booking.
  - Kinetic: an agent agreement is not saved from an old page ("Reload the page"). It would have stored every charge as import and dropped the name of the signed copy (3753).
  - RKS: cash of 2,00,000 or more is refused, and closing a booking in the cases that the new page lists.
  - From 3758 on: a filed paper is not moved or removed without a reason.
  - Kinetic has three House BLs today, all Drafts, so the BL points touch little.
- Nothing is saved wrongly by an old page; it is refused or shown as before.

### Tested, on local copies only

- All 133 files on a fresh copy of the live structure and data, once in number order and once in the order of the release: the same database. Each refuses a second run. All undone in reverse: 3,207 functions with their rights, policies, triggers and views as before. Only the new tables, columns and indexes stay, with ten history triggers, two read rules, and the rule that keeps the store of signed BLs closed. Then all run again: the same as the first time.
- `node scripts/test-release.mjs --db <copy> --old <copy before round two>`: GREEN, all 120 passed (types, lint, build, offline suites, database suites, Fedrex the same).
- RKS and Fedrex, everything a person can call before and after, as full text (made with 3500 to 3755 and 3758, before the last corrections): RKS 19,796 answers, of which 19,496 the same; 196 belong to the two functions that can no longer be called directly, and 104 have new fields, rows or settings of this work. No figure changed. Fedrex 9,207 answers, 9,169 the same, the others new fields and settings. A second run compared what about 11,600 calls write.
- After that comparison 3752, 3753, 3755 (a comment only) and 3602 (cancelled BLs of NVOCC) were corrected and 3756 was added. At RKS that touches only sending a proforma and changing a request; both were tested by themselves, and Fedrex was compared again in the one command.
- One NVOCC export and one NVOCC import from booking to close by the people who do the work, with the BL approved, signed and released (in the one command; the payments and the agent's account were put in by the test). The same on screen before the last join, with the closing of one freight import.
- The faults that two testers found in the last check, each repeated and then tested as put right: `tests/kinetic/last-check-db.sql` and the suites of the pages. On screen again: two House BLs with one sent back, a cross trade, VGM ticked without weights, Close booking pressed twice, the RKS invoice changed to Local and back (also with a narration typed and a local line added), a proforma sent with a remark about local charges only, a paid Kinetic proforma in the list, a portal request approved without a false entry in the error log, the counts of RKS and Kinetic on Everything and in the Company report.
- Signature: 120 checks on the real function with a sample signature. Staff, portal and other companies are refused; the signed file is not given out before the issue or after a change; the PIN works as before.
- BL approvals and SI on screen: 31 of 31 steps, from putting up the SI to the signed BL, as Documents, two Admins, Accounts and Containers staff; phone, 1280, 1440 and dark; also with the keyboard alone.
- The three corrections of the last join on screen: Kinetic freight, Kinetic NVOCC, and the date also in the RKS booking form on a phone.
- The nine cross trades of today: no local invoice asked for; every other booking answers as before.
- 320 NVOCC bookings, half of the containers with a running clock: every list within its limit of 1.5 to 2.5 seconds.
- Before the last join: twelve Kinetic pages in dark mode, fifteen RKS pages on a phone, the figure pages and Homes at 1440 and 390 wide.

### Not tested

- The live database, live logins and the suites `tests/smoke`, `tests/roles`, `tests/booking/readback.mjs`: for Release & QA after the release.
- The live storage and sign-in with `sign-document` (stand-ins here), WhatsApp, e-mail, Zoho and bank with Kinetic's own account, alerts on a real phone.
- One person signed in on two browsers with two companies open: in our test both windows are at the same local address. Open Kinetic in one browser and RKS in another with the same login on the real address, save something small in each, and see that each stays in its own company.
- A debit note on screen (the credit note was made; both use the same code), and two people working in one booking on screen (tested in the database only).
- Each switch file undone alone was tried in the database; on screen only the BL screens (3749) were looked at with their switch off.

### Undo

- Website: go back to the deployment before.
- To switch off only the new BL screens or the signature: the undo of 3749 or 3721, nothing else.
- Database: the undo files in reverse number order, 3758 first, 3500 last. Do not skip any.
- Function `sign-document`: put the version of before back, last.
- What people typed stays in its tables and is shown again when the files are run again. Signed BLs stay in their closed store.
- Not taken back: containers moved out of merged depots (3737), release types that were set, and VGM figures copied to the containers.
- Boxes ticked by hand on Permissions for Office expenses and Local charges must be ticked again after an undo and a new run.
- Run the undo and the website together, or pages ask for functions that are gone.

### Waits for a person

- A House BL draft that is not needed has no button to take it away. While it stands, the booking says "Sailed" instead of "BL released" until it arrives, and an Admin closes the booking with a note. The owner: shall there be such a button?
- The owner: does an amended BL need a new approval? Now it is signed with the PIN, as before.
- The owner: white on the light green main button is hard to read in dark mode at Kinetic, Approve included. Older than this work; it is part of the preview with easier colours.
- Connect Kinetic's own Zoho and bank.
- The accountant's word on the SAC codes and GST rates of the local charges.
- The words of the privacy page are a draft.
- The list of 40 lifecycle phases set by hand (3681) is to be looked over.
- On GitHub: make the test run a condition for `main`.
- Who hears the down alert, and how.
- Smaller decisions of the owner are listed in the session's report: who may see line invoices with amounts and repair costs, who may change sailing dates, and four older RKS figures that count differently on two pages.
