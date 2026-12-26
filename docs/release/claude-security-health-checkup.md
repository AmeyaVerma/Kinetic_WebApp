# For Release & QA: `claude/security-health-checkup`

Not live. Nothing here has been run or deployed on the live project. Based on `main` at 6ac4c3c4.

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
