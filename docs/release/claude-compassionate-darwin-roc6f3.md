# claude/compassionate-darwin-roc6f3 (ERP Functionalities session)

## 26 Dec 2026: rounds one and two together

**State: built and tested on local copies. It waits for two things: the owner's yes, and Release & QA. Until then: do not merge, do not run the database files, do not deploy.**

This entry replaces the earlier ones. Nothing in it is live, except the Kinetic BL backside of commit `6ac4c3c4`, which was live before the release rule (undo: revert that commit).

The health check of the security session (`claude/security-health-checkup`, `2b1d73a0`) went live by itself on 26 Dec with 3450 and 3451 (`main` = `c6d2fb81`). This branch holds that `main`. So the SQL starts at 3500, the undo stops at 3500, and 3450 and 3451 stay. Do not put the `sign-document` of `main` back after this release, except in an undo: it does not know the signature by approval.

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
- Vendor bills, their lines, purchase payments, bank matches and rebate notes keep a full history: who, when, before and after (3668). Admins read it.
- A date typed without slashes is taken: 05012027 is 05/01/2027. What is not a date is said in words under the box, and a new booking does not go on until it is put right.
- Lists, pickers and pop-ups by keyboard, names for screen readers, a visible focus ring. No design change.

RKS and Fedrex
- Stay as they are, except the points above that name RKS and the security corrections of 3735. What those change at RKS:
  - staff no longer read the totals of old quotes and quotations, the full copy kept of a reused booking, or the quoted sell of a booking. The card "Sell price against the quote" is therefore for Admins only. No booking has a quoted sell today, so nobody loses a figure now.
  - the account statement is hidden for every RKS customer login, of every role, until the owner decides. Today the RKS portal shows it: the card "Statement of account" with PDF and Excel under Invoices and payments. The card is gone there, and both functions behind it, `rks_portal_statement` and `account_statement`, give an RKS customer nothing, also when they are called directly (3735). The older portal page, which stands in when the portal's own page cannot be read, does not offer it to an RKS login either, on any address: it goes by the company of the login. No mail, link or export gives it to a customer. Invoices, receipts and payments stay as they are, our staff read the statement as before, and Kinetic is not part of this.
  - two functions can no longer be called directly (no screen calls them).
- RKS: an Admin can delete a Tax Invoice only on the day it was made and only if it was never sent: by mail or WhatsApp, to the portal, to Zoho, or ticked as given to the customer (3667). After that it needs a Credit Note. Before, any Tax Invoice that was not in Zoho could be deleted.
- 3752 closes a door at all three companies: a signed-in person could write a request into the approvals that was "Approved" already, with any name as the one who decided. A request now starts as waiting, nothing of a decided one changes any more, who asked stays, and the real name goes on the decision. The pages work as before.
- 3755, all three companies: the check before approval says it when a local invoice bills ocean freight, or when the ocean freight of the booking is on another invoice already. At RKS and Kinetic the proforma then goes for approval only with a written reason, like everything else this check finds; the page shows the box for it. So a second invoice with ocean freight on one RKS booking needs a reason from now on.
- 3756, RKS and Kinetic: the remarks about local charges ("last time this customer paid less") hold nothing back. Only a rate under the agreed one asks for its reason.
- On screen at RKS too: a new invoice starts as Local, without the freight line, when the freight is billed already, and choosing Local takes the prefilled freight line out unless somebody typed on it (choosing Freight brings it back); My work says "Freight invoice is made: tick it once it is sent" when only the tick is missing; the Company report no longer counts a BL or DO as pending when every container of the booking is back.

Corrected while testing (3734 to 3739, 3750 to 3756 and some earlier files in place)
- Doors that stood open to a signed-in person or an outside login are closed (3735). That holds for a customer login that was closed as well: its portal account is gone, but the person is still a customer (`_portal_fenced`).
- The long lists are quick with ten times the bookings, and the container clock is a quarter quicker (3736, 3561, 3571).
- Containers: a declared VGM counts, a container stands where its trip ended, a CRO issued again has its own number (3737). Messages say where a container is in plain words (3750).
- Home, the list, My work and the booking page ask for the same next step, and a booking that cannot close says what is missing (3738). A Kinetic booking closed without its invoice says so on its own page, as the list of Accounts does (3751).
- Company report, MIS and MD Home have an NVOCC booking at the same stage as every other page (3739).
- The agent's account charges a per BL charge and a per BL commission for every House BL, as the local invoice does; once one is issued, a draft that is left over is not charged. A booking does not close while an agent still owes us for it; an agent with nothing to settle holds it only while the month runs. Only an Admin ticks "Agent SOA for the month" (3753). An export with two House BLs is "BL released" only when both are out. A cross trade needs no Indian shipping bill for its Tax Invoice (3754).
- One answer on every page: VGM, CRO, sent back BLs, what a proforma waits for, "Zoho is not connected" instead of "All in Zoho", sailed and arrived in the right tense, old sailed bookings stay on the Home list (3754 and the screens).

From the security health check (all companies; live since 26 Dec, listed here because this branch joins it; new on top of it are only the fingerprint with an Admin's approval and that removing a rate line still asks for the reason)
- A wrong signing PIN is counted in the database before it is looked at, so many tries at the same moment no longer pass the lock of 5 (3450). Each signature keeps the fingerprint of the file that came in and of the file that went out, with the PIN and by an Admin's approval alike.
- The keys of the timed functions are compared in constant time; links in invites and notifications lead to our own site only; the mail check asks for the mailbox's own company; a problem report links only its own screenshot.
- The site sends two more headers (`Content-Security-Policy` for base, forms and framing, `Cross-Origin-Opener-Policy`).
- A save in the background that fails is said on screen. Kinetic Rates: adding and removing a line goes straight to the database; where lines are kept, removing still asks for the reason. Bookings are read before what is matched to them, long lists are read to the end, and the monthly export has the last day of the month.
- Salary: changing the month quickly no longer mixes two months, also when something saved in the month before answers late, and an error stays readable.
- Fedrex: a tariff whose rates could not be saved is set aside and said, and a job order takes the newest active tariff. A customer gets one running tariff for one CFS, a tariff made today can get its rates today, a copy that fails half way changes nothing, and Masters counts the shipping lines and vessels. These are the only changes in Fedrex's own pages (`CfsJobOrderPage`, `CfsTariffs`, `CustomerTariff`, `CfsMasterEdit`; `tests/release/fedrex.json` was renewed for exactly these).
- Settings: Year close, Monthly export and Emails open their own page again (wrong on live now). The "Saved" tick on a button no longer breaks a tab (on live now).
- Master data, Vendors, CFS: Add works. Purchase PDFs open in the simple view. The history of a booking and the audit export name colleagues whose home company is another one.
- 3451: whether a second Admin must agree on an SOA, and who may manage portal logins, goes by the role in the company concerned. So reopening an SOA or not carrying one over asks for a second Admin whenever the company has one; before, that depended on which company the others had open. The Fedrex comparison leaves this one function out.
- Newer versions of libraries, and four layout files that nothing used are gone.

Corrected after the review of Release & QA (in the files themselves)
- 3737: merging two depots failed when a booking had an open CRO of the same size at both. Now the merge goes through: such a CRO stays open at its old depot, nothing is voided, and a pick-up takes the newest CRO and goes out of the depot it was merged into. The CRO card, "Allocate boxes", "Re-issue CRO" and the mail read such a CRO at that depot too. The one-time step of the file goes by the same rule. (Live had no CRO on the copy of 25 Dec.)
- 3754: "CRO issued" counts the newest open CRO of each size, as the allocation of containers does. A CRO issued again for another depot counted the same containers twice. The page cannot issue one size from two depots: when the depot changes it voids the CRO of before, and nothing on a CRO tells a split from an issue again. So if one size really goes out from two depots, only the newest CRO counts and "CRO issued" does not tick itself: tick it by hand on the Lifecycle.
- 3737: a container put on another booking between midnight and 5.30 in the morning counted as put there the day before, and could be moved back to where its last trip ended. The day in India counts now. Found by running the checks after midnight; two older checks that read the server's date (`tests/zoho/bank-feed-db.sql`, `tests/morning/kl-morning-db.sql`) now go by the day in India too.
- 3626 and 3629 no longer switch on Kinetic's weekly check and morning summary; 3758 does, with the other switches.
- The undo of 3521 and of 3560, see Undo.

Corrected after the second review of Release & QA
- Statement of the RKS portal: see "RKS and Fedrex" above.
- `sign-document` took the signature, the stamp and the company of the audit line from the person's home company. An Admin at home in Kinetic with RKS open put Kinetic's signature on a BL of RKS. This is live today and older than this work. Now the company is that of the BL's own booking, looked up by the server; it must be the company that is open, and the person must be an active Admin of it, by membership. A BL of a company that is not open is refused, a booking that does not exist too, and a company without its own signature gets a sentence that says so, never another company's signature. RKS and Fedrex have no signature uploaded on the copy of 25 Dec: signing there says so until an Admin uploads it.
- An Admin by membership only can now sign and set a PIN, and an Admin of another company only cannot. The PIN stays one for each person, for all companies; its audit lines go to the company that was open. Siddharth and Ameya are Admins of all three companies and keep everything.
- For a freight shipment the server asks the rule of unpaid invoices of that shipment. No page signs one today. The number of a House BL from the BL maker is refused with the id of a freight shipment: a call made by hand could sign a BL that way which was not issued.
- A PIN that cannot be read is no longer taken for "no PIN yet".
- Rates and Invoicing of Kinetic: once the last charge of a booking was removed, Invoicing kept showing it until a reload and could put it on an invoice. Now it goes at once. A charge that could not be saved is taken off the page again, with the message. When nothing was deleted, Invoicing says so. A line removed in Invoicing while the list was still being read does not come back with that read.

Corrected after the third review of Release & QA
- Two companies open in two windows: the call to `sign-document` names the company on screen itself (`x-sd-company`), on every address: company address, www, vercel.app, localhost. It writes nothing. The correction of before wrote the login's saved company at every signing call, also at just opening Signing or Print BL, and the other window, which goes by the saved one, then saved into the wrong company. The function and `auth_tenant_id` take the header from staff already, for a company they are a member of. No build switch is needed: `VITE_FUNCTIONS_COMPANY_HEADER` stays as it is. The site of before sends no header and works with the new function as it did.
- `sign-document` settles the company once, at the start of a request, and names it in every later question. Before, the rule of unpaid invoices went by the saved company again, and nothing was found unpaid when another window had moved it in between.
- A signed or surrendered BL is refused when the picture of our signature is not uploaded, the grey one for the scan copy, also when a stamp is there. Before, a surrender could go out with an empty signatory box.
- A freight shipment without a House BL number is refused with a sentence that says so: without a number the check for another booking's BL was left out. Every page that signs sends the number, and none signs a freight shipment today.
- Invoicing: a charge removed before its own save had answered left the page only. Now it is taken off in the database as soon as it has landed, with the reason that was typed where lines are kept, and a failure is said and shows the line again. The same for a line that was saved and read again while the reason was being typed, and for a line of a new booking removed before the booking itself was saved. A line removed twice (pressed twice, or read again and removed once more while its save was still running) stays removed, without a false error.

### Database

- Files: `supabase/migrations/3500` to `3758`: 133 files, each with its own undo file. None has run on the live project. 3450 and 3451 are on live already: do not run them again, do not undo them.
- On 26 Dec, after 3450 and 3451 went live, the live structure was read again (reading only) and held against our copy: 1,764 functions, 852 rules, 5,525 columns, all triggers, indexes and views. The same, but for one comment line in `_fin_lines` and the wording of the phone check on `profiles`, which these files do not touch.
- Order: the file number. Run each file as one transaction and stop at the first error: `psql -X -1 -v ON_ERROR_STOP=1 -f <file>`, the undo files too. The files have no `begin` and `commit` of their own: without `-1` a fault leaves half a file behind and the 5 seconds below do not count. Another tool must do the same, one transaction for each whole file.
- `claude/rks-portal-new-ui` changes two of the same functions in its 3472: `account_statement` and `rks_portal_statement`. Both branches close the statement for RKS and both expect the text of before, so the second one stops with "not as expected" and changes nothing. Both ways were tried on a copy:
  - This branch first, as planned: in 3472 leave out its two lines for `account_statement` and `rks_portal_statement`. The rest of 3470 to 3472 runs as it is.
  - That branch first: in our 3624 the old and the new text of `account_statement` need the added words `or public.is_rks_tenant(public.auth_tenant_id())`, and in our 3735 the two lines for these functions are left out.
  - On the page, `src/pages/rks/portal/RksPortal.tsx`: take the version of that branch. It shows one line that asks for a statement by a request; that line needs its change in `PortalRequests.tsx`, so it is not shown here.
- A second run of a file stops by itself and changes nothing.
- Every file from 3500 on, and every undo, waits 5 seconds at most for a busy table (`set local lock_timeout`, on its first lines). It then stops with "canceling statement due to lock timeout", nothing is changed, and it is run again.
- Who runs them: the usual role. **3521, 3580, 3675 and 3720 change rules on the file storage (`storage.objects`), so they need a role that may change its rules.** The role `postgres` of the live project should be able to; that is to be confirmed. The SI files use the storage rules of the booking documents and need nothing new. Check this before starting; if that role is not at hand, stop.
- Before starting: a fresh backup, and pause the frequent jobs `bl-auto-check`, `push-run` and `ops-alerts`. On 25 Dec they locked against the release (two failed runs, no harm).
- Five new jobs start by themselves as soon as their file has run: `kl-mto-remind` (3501, 03:37 UTC), `kl-booking-upkeep` (3564, at 17 and 47 past every hour), `kl-box-warnings` (3566, 03:04 UTC), `kl-cutoff-reminders` (3566, at 22 past every hour) and `office-renewals` (3580, 02:37 UTC). Run this pause before the first file, and once more straight after 3501, 3564, 3566 and 3580:
  `select cron.alter_job(jobid, active := false) from cron.job where active and jobname in ('bl-auto-check', 'push-run', 'ops-alerts', 'kl-mto-remind', 'kl-booking-upkeep', 'kl-box-warnings', 'kl-cutoff-reminders', 'office-renewals');`
  At the end the same line with `active := true` and `where not active`. (Not run here: the stand-in for the timer on our copies cannot pause.) If the release is undone, see Undo.
- 3690 builds an index on `audit_log` in the ordinary way, so saving waits while it is built. Measured on a copy with 73,155 rows (282 MB, 47,005 of them in the index): 0.1 seconds. No special step needed.
- Files that switch things on: 3637, 3659, 3758 (also Kinetic's weekly check and morning summary), 3699, 3710, 3721, 3749. Hold them back, with 3693, until the new screens are live, and run them last, 3693 at the very end. Plain number order gives the same database; both were rehearsed.
- 3693 closes the old way of removing a line. Run it only when the new screens are live.
- After the last file run `analyze`, or the first weekly check is slow.

Order of the release
1. Look that 3450 and 3451 are on live (they are, 26 Dec).
2. The two functions (see "Functions to deploy"), `sign-document` first. They work with the site and the database of today.
3. Pause the jobs, then the database files in number order, without 3637, 3659, 3693, 3699, 3710, 3721, 3749 and 3758.
4. The website, straight after. Database and website belong together.
5. The MTO dates, on the new screen (see "Data to put in"). The site of before has no fields for them. The job that asks for them is still paused.
6. The switches: 3637, 3659, 3758, 3699, 3710, 3721, 3749. Then 3693. Then `analyze`.
7. Switch the paused jobs on again, the five new ones too. Approve one BL, issue it and look at the signed file.

### Functions to deploy

Two, each with the JWT setting it has today:

| Function | JWT | Why |
|---|---|---|
| `sign-document` (`index.ts` and `approval.ts`) | on | the signature of the BL's own company, the signature by approval |
| `bl-auto-check` (with `_shared/bl`) | off | key compared in constant time; not deployed with the health check |

`invite-member`, `report-mail` and `push-send` are on live and the same here: nothing to deploy.

### Switches

Rows of Kinetic in `kl_settings`. Each can be turned off alone, by its undo file:
- 3721 `bl_auto_sign`: the signature by itself. Off: the PIN, as today.
- 3749 `bl_approval_screen` and `bl_si_compare`: BL approvals on their own screen, and the SI beside the BL. Off: BLs wait on the Approvals page, as today.
- 3758: 13 switches of payments, bills and papers (among them cash limit, payment checks, a purchase bill entered once, bill types, file rules and the BL check). They were in 3679 and would have been on while the old site was still live, so they have their own file now. The same file switches on Kinetic's weekly check (Fridays) and morning summary (Monday to Saturday).
- 3637, 3659, 3699, 3710: the switches of each part of the work.
- Stay off until the owner or a connection asks for them: `nv_freight_certificate`, `nv_icd_no_cfs`, `zoho_open_list`.

### Data to put in

- Once the new website is live and before the job `kl-mto-remind` is switched on in step 7: Kinetic's MTO certificate valid until 31/07/2027 and MTO insurance until 20/08/2027, by an Admin in Company settings of Kinetic, card "MTO papers". Without them the job writes a reminder for missing dates.
- Kinetic's signature and stamp pictures, colour and grey, are already uploaded in Company settings (looked at on 26 Dec, reading only). Without the grey one an Original is not signed.
- Everything else is typed by the staff on the screens: agent agreements, local charges, free-day standards, office expenses, salaries, sell rates and slot costs.

### What pages left open from before do

- They cannot remove a line until they are reloaded (3693).
- Approving a BL there puts no signature on; the BL then shows an Admin the button "Put our signature on".
- They show no "Previous use" for a reused booking until they are reloaded (3735).
- The Company report of an old page works out NVOCC stages from the dates, as before, until it is reloaded.
- Between step 3 and step 4, and on every page that was not reloaded, these are refused with a sentence that says why. Keep that time short, best in the evening.
  - Kinetic: an Original, Surrender, Seaway or Express BL is not issued without an Admin's approval, and the old page has no button to ask for it. Any other BL than a Draft needs its on board date. The text of an issued BL is locked.
  - Kinetic: "DO released" is not ticked while a paper is missing. Only an Admin ticks Close, and a booking without a container does not close. The status of a booking is not typed. A container date in the future is refused. Only an Admin takes a container off a freight booking.
  - Kinetic: an agent agreement is not saved from an old page ("Reload the page"). It would have stored every charge as import and dropped the name of the signed copy (3753).
  - RKS: cash of 2,00,000 or more is refused, and closing a booking in the cases that the new page lists.
  - RKS: no Tax Invoice can be deleted from an old page, not even one made the same day (3667). The new page asks to tick that it was not sent in any other way, and the old page cannot send that tick. Reload the page.
  - From 3758 on: a filed paper is not moved or removed without a reason.
  - Kinetic has three House BLs today, all Drafts, so the BL points touch little.
- Nothing is saved wrongly by an old page; it is refused or shown as before.

### Tested, on local copies only

- On the joined code with the security health check: all 133 files (3500 to 3758), on a fresh copy of the live structure and data where 3450 and 3451 have run as on live, once in number order and once in the order of the release: the same database. A second run is refused by each of them. All undone in reverse, and also undone after step 3 alone: the 1,763 functions of `public` with their rights, the policies, triggers, views and timed jobs as before. Only the new tables, columns and indexes stay, with ten history triggers, two read rules, and the rule that keeps the store of signed BLs closed.
- `node scripts/test-release.mjs --db <copy> --old <copy before round two>`: GREEN, all 127 passed (types, lint, build, offline suites, database suites, Fedrex the same).
- The two faults of the review, repeated first on a copy, then tested as put right: `tests/kinetic/boxes-follow-db.sql` (the merge, the pick-up, and the one-time step of the file on CROs left behind), `tests/kinetic/crodepot.run.mjs` (the depot the screens read) and `tests/kinetic/last-check-db.sql`. The undo, also of a release given up before the switch files: `tests/release/undo-safe-db.sh`.
- The new headers in a full Chromium, with the site served by the rules of `vercel.json` itself: a PDF in a frame, a PDF made here and a stored file in a new tab, the print window, a download, the BL preview, the SI beside the BL and calls to another address. All work, the browser reported nothing blocked.
- RKS portal on screen, as Admin and Accounts of a customer, 1440 and 390 wide: the card is gone, the invoices stand there. The Kinetic portal gives the same picture as before, dot for dot. In the database every role: `tests/access/open-doors-db.sql`.
- Kinetic on screen, 1440 and 390 wide: the last charge removed on Rates, then Invoicing without a reload: gone. Salary: month changed while a tick was still being saved: the open month stays. Both faults were seen first with the code of before. The rules behind them: `tests/kinetic/charges.run.mjs`.
- On screen, each fault seen first with the code of before: the older portal page on an address without a company name, for an RKS and a Kinetic customer as Admin, Accounts and Viewer (RKS: no statement; Kinetic: as before); a line removed in Invoicing while the read was held back; two windows of one browser with one login, Kinetic and RKS, on an address without a company name: in the Kinetic one Signing opened, a PIN set, a BL surrendered with the stamp, our signature put on an approved BL and its signed copy printed; the saved company stays RKS and a record sent from the RKS window lands in RKS (with the page of before: in Kinetic); a charge added in Invoicing and removed while its save was held back: gone in the database and after a reload. The rules behind them: `tests/portal/olderpage.run.mjs`, `tests/kinetic/charges.run.mjs`, `tests/kinetic/signcompany.run.mjs`.
- Kinetic Rates on screen: a line added, taken off with a reason, and a failed save and a failed removal said.
- RKS and Fedrex, everything a person can call before and after, as full text (made with 3500 to 3755 and 3758, before the last corrections): RKS 19,796 answers, of which 19,496 the same; 196 belong to the two functions that can no longer be called directly, and 104 have new fields, rows or settings of this work. No figure changed. Fedrex 9,207 answers, 9,169 the same, the others new fields and settings. A second run compared what about 11,600 calls write.
- After that comparison 3752, 3753, 3755 (a comment only) and 3602 (cancelled BLs of NVOCC) were corrected and 3756 was added. At RKS that touches only sending a proforma and changing a request; both were tested by themselves, and Fedrex was compared again in the one command.
- One NVOCC export and one NVOCC import from booking to close by the people who do the work, with the BL approved, signed and released (in the one command; the payments and the agent's account were put in by the test). The same on screen before the last join, with the closing of one freight import.
- The faults that two testers found in the last check, each repeated and then tested as put right: `tests/kinetic/last-check-db.sql` and the suites of the pages. On screen again: two House BLs with one sent back, a cross trade, VGM ticked without weights, Close booking pressed twice, the RKS invoice changed to Local and back (also with a narration typed and a local line added), a proforma sent with a remark about local charges only, a paid Kinetic proforma in the list, a portal request approved without a false entry in the error log, the counts of RKS and Kinetic on Everything and in the Company report.
- Signature: 199 checks on the real function with sample signatures, a different one for each company (`tests/kinetic/bl-auto-sign/api.mjs`). Home company, open company and company of the BL in all 27 ways, with the PIN; also the scan copy, the surrender stamp, a freight shipment, a BL without booking, Admin by membership only and Admin elsewhere only, a BL number that belongs to another booking, the page's own call for each company, on its own address and on one without a company name, while another window saved another company (the saved one stays), the saved company moved in the middle of a request, the preflight and the refusals as a browser reads them, a missing signature or number, and the same by approval. Staff, portal and other companies are refused; the signed file is not given out before the issue or after a change; 12 wrong PINs at the same moment: 5 are looked at, the others refused; the audit lines hold the fingerprints. For a person whose home company is the open one, the PIN path of RKS, Kinetic and Fedrex gives the same 145 lines of answers as before, apart from the fingerprints; and the new function gives the same answers on the database of today with 3450 alone.
- BL approvals and SI on screen, again on the joined code: 31 of 31 steps, from putting up the SI to the signed BL, as Documents, two Admins, Accounts and Containers staff; phone, 1280, 1440 and dark; also with the keyboard alone.
- The three corrections of the last join on screen: Kinetic freight, Kinetic NVOCC, and the date also in the RKS booking form on a phone.
- The nine cross trades of today: no local invoice asked for; every other booking answers as before.
- 320 NVOCC bookings, half of the containers with a running clock: every list within its limit of 1.5 to 2.5 seconds.
- Before the last join: twelve Kinetic pages in dark mode, fifteen RKS pages on a phone, the figure pages and Homes at 1440 and 390 wide.

### Not tested

- The live database, live logins and the suites `tests/smoke`, `tests/roles`, `tests/booking/readback.mjs`: for Release & QA after the release.
- The live storage and sign-in with `sign-document` (stand-ins here), WhatsApp, e-mail, Zoho and bank with Kinetic's own account, alerts on a real phone.
- One person signed in on two browsers with two companies open: in our test both windows are at the same local address. Open Kinetic in one browser and RKS in another with the same login on the real address, save something small in each, and see that each stays in its own company. In two windows on one address without a company name (www, vercel.app), the window shown or opened last still puts the saved company to its own, as today, and so do a few other actions (reading the freight bookings or the charges, the Readiness page): only signing no longer does.
- The click-through list of the security health check, by a person with a login: a Fedrex tariff made new and as New version; the monthly export with a row of the last day of the month; a salary line marked paid and taken off again; the invite mail opens our site; a wrong and then the right PIN on a BL.
- `invite-member`, `report-mail`, `push-send` and `bl-auto-check`: read and joined, not run here. The mailbox check (`api/mail-check.mjs`) too.
- A debit note on screen (the credit note was made; both use the same code), and two people working in one booking on screen (tested in the database only).
- Each switch file undone alone was tried in the database; on screen only the BL screens (3749) were looked at with their switch off.

### Undo

- First pause the jobs with the line under "Database", also on a later day: the undo files wait only 5 seconds for a busy table as well.
- Website: go back to the deployment before.
- To switch off only the new BL screens or the signature: the undo of 3749 or 3721, nothing else.
- Database: the undo files in reverse number order, 3758 first, 3500 last. Do not skip any. The same holds when the release is given up after step 3, before the switch files of step 6: their undo files then change nothing.
- If it is given up in the middle of step 3: begin with the undo of the last file that went through, and take every one below it.
- Then function `sign-document`: put the version of `c6d2fb81` back. 3450 and 3451 stay: that version needs them. `bl-auto-check` can stay.
- 3521: a pass an Admin gave for one door of an import, the House BL alone or the DO alone, is set aside, because the old rule would read it as a pass for both. It comes back when 3521 is run again; until then an Admin passes that booking anew. Other passes stay and cover everything again, as passes did before.
- 3560: takes only the four people it put on the list of container notices; people added since stay. Closing by itself is off again, also when an Admin had said yes.
- What people typed stays in its tables and is shown again when the files are run again. Signed BLs stay in their closed store.
- Not taken back, and no harm: the column `ff_shipment_id` of `work_items`, which may stay empty (3684), containers moved out of merged depots and open CROs that went with them (3737), release types that were set, VGM figures copied to the containers, Kinetic's NVOCC booking counter, set right by 3572 (64 instead of 63 on the copy), two retired rows in the list of rights (`appr.type.bl_draft_to_real.view` and `.use`, 3500), the version numbers of the records that were touched, and the lines of the history.
- Boxes ticked by hand on Permissions for Office expenses and Local charges must be ticked again after an undo and a new run.
- Run the undo and the website together, or pages ask for functions that are gone.
- Last, switch the three old jobs on again, or phone alerts, operations alerts and the BL check stay off. The undo files take the five new jobs away and do not touch these three:
  `select cron.alter_job(jobid, active := true) from cron.job where not active and jobname in ('bl-auto-check', 'push-run', 'ops-alerts');`

### Waits for a person

- The owner: the papers to agents (3542) have one record of the issuing company and its bank, for RKS and Kinetic together. It is empty now and changes nothing. Once name, address, tax number, bank, account and SWIFT are all filled, new rebate debit notes of RKS go out in that company's name and bank, without RKS's LUT number, and the check for the LUT is not made; notes raised before keep their name. An Admin of Kinetic can fill and change it too. Is that wanted, or shall only an Admin of RKS change it?
- The owner: 3580 gives Office expenses (see and enter) to everybody of the staff who holds the box "No dues". On the copy of 25 Dec that is one person, the one of Accounts, at RKS and at Kinetic. Look at the list again on the day; the boxes are on Permissions.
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

### Left out on purpose

- `claude/rks-lifecycle-tick-visible` (easier to see tick circles on the Lifecycle of RKS and Kinetic) is not in here: the owner has not seen it. It meets this branch in one place, the imports at the top of `src/components/rks-booking/LifecycleView.tsx`. Keep both sides: `import { CalendarDays, Check, Minus } from 'lucide-react'` and the line with `focusNextStep, focusStepAgain` below it. Everything else joins by itself. Whoever is second does this.
