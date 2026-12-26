# Release note: `claude/security-health-checkup` (health check session)

## 26-27 Dec 2026: fixes for everything the testers found in the joined build

**State: finished and tested on local copies, on top of `claude/compassionate-darwin-roc6f3` (`13e2319a`). Not merged, not deployed, no database file run on the live project. It waits for the owner's yes.**
The part below "Already live" went live on 26 Dec (`c6d2fb81`).

### Order to go live
1. All database files of the joined build (3500 to 3758), then `3760_portal_own_only.sql`, `3761_kl_health_check.sql`, `3762_invoice_money_check.sql`. Each is one transaction, refuses a second run, and has its `_undo.sql`.
2. Deploy the function `portal-download` (keep its JWT setting) after the SQL, before the site. It gives a customer the kept copy of an invoice made here.
3. The site.
Undo: the site, `portal-download`, then 3762, 3761, 3760, then the rest.

The two portal branches change some of the same files (see "Joining" below).

### Found and fixed. "Live" = the fault is on the live site today
**Kinetic**
- High: a USD invoice was counted as rupees one to one, and a mixed USD and INR invoice was saved with other figures than the screen showed (live). USD lines now carry their own rate, and a rate of 1 or less is refused by the page and the database (3762).
- High: credit notes were taken off twice in the Sales register and customer totals (live, 3762).
- High: a debit note could not be issued on an NVOCC booking (live). It now asks which tax invoice it belongs to.
- High: pressing twice on a slow connection could record an agent payment twice.
- High: local charges: a rate change for a later or earlier day could overwrite that day's other rates.
- High: the hazardous answer was lost between a portal booking request and the booking (live, 3761).
- High: a settled agent SOA could be asked to reopen, but nobody could decide it (live, 3760). The bell said "approved" without doing it.
- High: wrong container count at a glance and in the booking's header when a booking has several types.
- Agent booking requests could not be approved, the delivery order lost its terminal (both live, 3761), a request without a weight stopped with a database error.
- Portal: wrong name on the agent's statement PDF, amounts missing in the Excel file, receipts not shown, "Open" on invoices with no file, no message after a gate move, logins reading helper calls of others (all live, 3760).
- Chitra could read receipt amounts through the API (3762). Dollars were missing in "Collected this month". "Charge lines 0" on Overview. Lists not refreshed after a change. One paisa rounding. A part payment could be negative.
- SI reader: unsure shipper or consignee is marked as unsure; .docx and files up to 15 MB are taken.
- Agreement tabs, note card, rates in the settlement PDF, "Start it", dates, agreement texts, pasted heading row.
- "Allocate boxes" no longer offers boxes that are on a live booking (live). "Issue CRO" at the top opens the page ready to issue.

**RKS**
- Admin menu: "Control" lay partly under the search box at 1366 and 1536 wide.
- A new booking with "same party" now saves the shipper's or consignee's name too; Overview, lists and exports showed it empty (live). Bookings made before keep their empty name.
- A closed booking counts its Close step and no longer offers "Mark next step done".
- Old customer portal: a failed read shows "Try again" in place of the old page. Receipts are shown (live).
- Salary month change, monthly office item counted twice, note keeping its place, MIS text, a space in the TDS note.
- USD invoices with a rupee line: tax summary and words in the PDF.

**Fedrex**
- High: a new tariff version that failed to save said "Nothing was changed", but invoices used its rates. It is now marked "Not saved" and no list or invoice reads it. The live data has no such tariff.

**Live data, read only:** no invoice on the live project is in a foreign currency with a rate of 1, so nothing needs correcting by hand.

### Left open, on purpose
- Decided by Siddharth on 27 Dec and built: `3763` (a temporary customer rate that ends goes back to the customer's rate of before) and `3764` (Fleet follows the container dates typed on a Kinetic booking). Both run after 3762, before the switches. Undo: 3764, 3763, then the rest. Dates typed before 3764 move nothing until a date of that container is typed or corrected. Test: `tests/kinetic/fleet-follows-db.sql`.
- VGM of 99,999 kg on a 20GP is accepted without a warning (seen once). RKS Home lists a booking under "Sales invoices yet to be made" though both exist (seen once).
- The six points agreed with ERP Functionalities (`8782a42c`) were not touched here.

### Tested
- Types, lint, build and every offline test. New: `tests/access/health-check-db.sql`, `tests/cfs/tariff.test.mjs`, and cases for rounding, closed bookings, the box picker, local charges, pasted agreements and the SI reader.
- All 138 database files on a clean copy; the three new ones forward, undo, forward.
- RKS working day 192 of 192, Kinetic working day 56 of 56. Export and import from booking to close (`whole-way-db.sql`) passes on a copy that has an agent.
- Fedrex answers before and after are the same, except the list of permission boxes and one security setting that this release changes.
- On screen, signed in as test people: USD and mixed invoices, debit note up to its last confirmation, Sales register, Home, double payment on a slow connection, settlement PDF, SOA reopen from the bell (done, and refused), local charges with a future date, customer and agent portal, kept invoice copy, failed portal read, tariff failure, new RKS booking, closed booking, box picker, Issue CRO, menu at six widths.
- `claude/rks-lifecycle-tick-visible` (`ab562939`) looked at signed in, RKS and Kinetic, 1366 and 390 wide: circles are clear, no errors, nothing too wide. Looks only.

### Not tested
- 14 database suites and scripts need live-like data that a copy without customers does not have; they stopped the same way before these fixes: sets, phone, open-doors, kl-salary, kl-morning, kl-roles, kl-weekly, rks-figures, kl-bl-maker, bl-auto-sign, bl-ui, booking-db, and rks-day and the Fedrex comparison inside the suite (both were run by hand, above).
- Only by types, tests or reading, not clicked after the fix: "Start it", salary month, office note, MIS text, SI upload on screen, agreement paste on screen, part payment, list refresh after a void, the message of a failed approval on the Approvals page, saved debit note through to payment.
- Zoho, mail, WhatsApp, bank, Google and live updates: none of them exist on a copy. RKS export and ICD to closing on screen, Freight Certificate, arrival notice.

### Joining with the portal branches
A trial join (nothing was kept) clashes in more files than the joined build alone does: `InvoiceRecords.tsx`, `InvoicingTab.tsx`, `RksPaidSidebar.tsx`, `CustomerPortal.tsx`, `KlPortal.tsx`, `ExternalPortal.tsx`, `features.ts`. Keep from here:
- `InvoiceRecords`, `InvoicingTab`: the lists refresh each other (`again`, `onChanged`), and a debit note asks for its tax invoice.
- `RksPaidSidebar`: no negative part payment.
- `ExternalPortal`, `rksPortal.ts`: a failed read shows "Try again".
- `CustomerPortal`, `KlPortal`, `klPortal.ts`: "Ask us for the copy" when there is no file, the kept copy when there is one.
- The portal branches also corrected receipts and the hazardous answer: compare their SQL with 3760 and 3761, so that one function is not replaced by an older text of it. Their files run after these.

---

# Already live (26 Dec, `c6d2fb81`)

The earlier note, as it was written before that release. Based on `main` at 6ac4c3c4.

**What changed:** security hardening, data fixes (Kinetic Rates add/remove, monthly export, reports loading order, salary month change, Fedrex tariff saves, failed saves now shown), dependency updates, four unused layout files removed, `CLAUDE.md` added.

**Order to go live**
1. Run `supabase/migrations/3450_signing_pin_attempts.sql`, then `3451_role_in_the_open_company.sql`. The ERP branch already carries this same 3450.
2. Deploy these functions, keeping each one's current JWT setting: `sign-document` (JWT on, needs step 1 first), `invite-member` (on), `report-mail` (on), `push-send` (off), `bl-auto-check` (off).
3. Merge to `main`.

**Tested:** type-check, lint, build, edge function type-check, 34 test files (the subdomain checks, `npm run test:subdomains`, are now part of `npm run check`); the PIN function in a rolled-back run on the live database; sign-in page on desktop and phone with the new headers.

**Signed-in screens and the three login tests** were run later on a local copy: see "Full signed-in test" below, which replaces the earlier "not tested" line.

**Click through before release**
- Kinetic booking, Rates: add a line, remove a line.
- Sign a BL: a wrong PIN, then the right one.
- Admin, monthly export: a row dated the last day of the month is in the file.
- Salary: change month quickly; mark one line paid and take it off again.
- Fedrex: new tariff, then New version.
- A PDF preview, a print window and a file download still open (new response headers).
- `supabase.functions.invoke` invite: the email link opens our site.

## Full signed-in test (26 Dec, on a local copy; nothing live was touched)
Copy: the live database's own structure and settings lists (440 tables, 776 policies), invented customers and people, the real login, API and
file servers, and this branch's edge functions. Code tested: main 6ac4c3c4 plus this branch. The ERP and portal branches are **not** covered.

| | RKS | Kinetic |
|---|---|---|
| Whole working day (tests/flow) | Passed, 191 steps | Passed, 56 steps |
| Screens and tabs opened, admin and 3 staff tick sets | 761 opened | 767 opened |
| Phone size, 12 screens each | Passed | Passed |
| Customer portal | Passed, except Receipts (below) | Passed |
| Agent portal | not used | Passed |
| Rates add and remove | not used | Passed |
| Invoice PDF, monthly export files, Excel | Passed | not clicked |
| Salary run, paid on and off | Passed | not clicked |

Fedrex: 11 menu screens opened as Admin; new tariff, New version, a second tariff refused, a failed save leaving the running version alone: passed.
`tests/booking/readback.mjs` passed. `tests/smoke/run.mjs`: 38 pages and 189 tabs opened, no crash and no empty screen; it still ends red, because it counts
the KYC notice of a sample customer as an error card, and looks for RKS approvals on `/approvals`, which now goes to Home (they are in the bell).

BL signing: wrong PIN, right PIN, lock after 5, 20 guesses at once (5 tried), staff and customers refused: passed.
Reads across companies, making oneself admin, giving oneself ticks: all refused. 3450 forward, undo, forward: passed.

**Found and fixed here**
- Settings, Bin and year close: Year close and Monthly export opened the Company page, Emails the Email templates (both companies, on live now).
- The "Saved" tick on a button could break the whole tab ("removeChild"), on live now. Guarded by `tests/layout/saved-tick.test.mjs`.
- Regressions of this branch, found by a second review and corrected: Kinetic Rates did not refresh Overview and Profit; Settings opened Readiness instead of the Bin.
- Salary: changing month while a line was still saving showed the old month's lines under the new month.
- Master Data, Vendors, CFS: Add always failed (sent a column the table does not have).
- Fedrex: Masters showed 0 shipping lines and vessels (same kind of fault); a tariff made today could not get its rates today; a customer could get
  two running tariffs for one CFS; a copied tariff could be left half saved.
- Purchase PDFs in the simple view never opened. Booking history and the audit export left out names of colleagues from another home company.
- SQL 3451: the second-Admin rule on SOAs and the portal-login right now read the role in the company concerned.
- SafetyPage and motionKit are also changed or carried by `claude/compassionate-darwin-roc6f3`, which still has both faults: keep this branch's version.

**Found, not fixed here**
- `sign-document` reads the person's HOME company for three things: the signature artwork (reproduced: an RKS BL signed by an Admin with home Kinetic
  carries Kinetic's signature), the "is an Admin" check, and the company of the audit entry. ERP Functionalities is fixing the artwork; all three
  need the BL's company and the membership role there. RKS has no signature artwork uploaded, so after the fix RKS signing asks for it first.
- The screens (`useAuthStore`) use the home-company role in every company. Nobody on live has different roles today, so nobody is hit yet.
- The RKS readiness page counts test logins by home company and can miss some.
- RKS customer portal, Receipts: calls `portal_receipts()`, which no SQL file creates. The tab is always empty.
- Kinetic has no invoice items on live (all 468 are RKS), so a Kinetic rate line has nothing to pick until items are added.
- `tests/roles/run.mjs` still expects the old fixed roles: 168 of its 1,066 checks no longer fit the tick system. It needs rewriting.

**Not tested:** Zoho, e-mail, WhatsApp and phone alerts (cut off on the copy), live updates between two people, the invite e-mail, a real phone.

**Undo:** redeploy the earlier `sign-document` first, then run `3451_undo.sql` and `3450_undo.sql`, then revert the merge.

## Merging with the other waiting branches (checked 26 Dec)
Conflicts with `claude/compassionate-darwin-roc6f3` in six files. Whichever goes second, keep:
- `SendButton.tsx`, `tests/layout/no-glow.test.mjs`: the ERP Functionalities version.
- `package.json`: its `check` line, plus `&& node tests/subdomains/run.mjs` at the end, plus the `test:subdomains` line.
- `RksPeopleSalary.tsx`: its queries (with `tenant_id`), plus the `seq` checks after each await and the message cleared in the effect, not in `load`.
- `useDataStore.ts`: its `removeCharge`.
- `KlRatesTab.tsx`: **neither side as it is.** That branch's Remove goes through `removeCharge`, which returns "no error" when the store does not hold the charge, so nothing is removed and nothing is said. This branch deletes directly, which 3692/3693 refuse. Keep this branch's `add` and `remove`, but in `remove` ask with `askWhy(l.name)` when `hidingOn()` and then call `supabase.rpc('hide_record', { p_kind: 'charge', p_id: l.id, p_reason: why })` with the id shown on screen. Then remove a charge on a freshly opened booking and see it go.

SQL numbers used twice, by `claude/compassionate-darwin-roc6f3` and `claude/kinetic-portals`: 3700, 3702, 3710, 3720. Renumber one side before running any of them; both notes name files by number only.
