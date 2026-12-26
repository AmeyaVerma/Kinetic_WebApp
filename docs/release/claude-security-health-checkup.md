# For Release & QA: `claude/security-health-checkup`

Not live. Nothing here has been run or deployed on the live project. Based on `main` at 6ac4c3c4.

**What changed:** security hardening, data fixes (Kinetic Rates add/remove, monthly export, reports loading order, salary month change, Fedrex tariff saves, failed saves now shown), dependency updates, four unused layout files removed, `CLAUDE.md` added.

**Order to go live**
1. Run `supabase/migrations/3450_signing_pin_attempts.sql`. If another branch also uses number 3450, renumber one first.
2. Deploy these functions, keeping each one's current JWT setting: `sign-document` (JWT on, needs step 1 first), `invite-member` (on), `report-mail` (on), `push-send` (off), `bl-auto-check` (off).
3. Merge to `main`.

**Tested:** type-check, lint, build, edge function type-check, 34 test files (the subdomain checks, `npm run test:subdomains`, are now part of `npm run check`); the PIN function in a rolled-back run on the live database; sign-in page on desktop and phone with the new headers.

**Not tested:** `tests/booking/readback.mjs`, `tests/roles/run.mjs`, `tests/smoke/run.mjs` (need test logins) and every signed-in screen.

**Click through before release**
- Kinetic booking, Rates: add a line, remove a line.
- Sign a BL: a wrong PIN, then the right one.
- Admin, monthly export: a row dated the last day of the month is in the file.
- Salary: change month quickly; mark one line paid and take it off again.
- Fedrex: new tariff, then New version.
- A PDF preview, a print window and a file download still open (new response headers).
- `supabase.functions.invoke` invite: the email link opens our site.

**Undo:** redeploy the earlier `sign-document` first, then run `3450_undo.sql`, then revert the merge.

## Merging with the other waiting branches (checked 26 Dec)
Conflicts with `claude/compassionate-darwin-roc6f3` in six files. Whichever goes second, keep:
- `SendButton.tsx`, `tests/layout/no-glow.test.mjs`: the ERP Functionalities version.
- `package.json`: its `check` line, plus `&& node tests/subdomains/run.mjs` at the end, plus the `test:subdomains` line.
- `RksPeopleSalary.tsx`: its queries (with `tenant_id`), plus the `seq` checks after each await and the message cleared in the effect, not in `load`.
- `useDataStore.ts`: its `removeCharge`.
- `KlRatesTab.tsx`: **neither side as it is.** That branch's Remove goes through `removeCharge`, which returns "no error" when the store does not hold the charge, so nothing is removed and nothing is said. This branch deletes directly, which 3692/3693 refuse. Keep this branch's `add` and `remove`, but in `remove` ask with `askWhy(l.name)` when `hidingOn()` and then call `supabase.rpc('hide_record', { p_kind: 'charge', p_id: l.id, p_reason: why })` with the id shown on screen. Then remove a charge on a freshly opened booking and see it go.

SQL numbers used twice, by `claude/compassionate-darwin-roc6f3` and `claude/kinetic-portals`: 3700, 3702, 3710, 3720. Renumber one side before running any of them; both notes name files by number only.
