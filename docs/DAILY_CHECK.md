# Daily check of the ERP

Siddharth, 24 Dec 2026: "keep checking the BL checker for improvements, keep improving the system every day, learn from faults and mistakes".
Read "Faults learned" before each check, look for the same kind of fault elsewhere, and add a line for every new one.

## What to look at
1. **Backup**: last `nightly-backup` run succeeded (GitHub starts it late, usually 6 to 8 AM IST).
2. **BL checker**: `bl_auto_runs` errors, `bl_auto_state`, `bl_sync_log` (`after`, `refused`), the last `bl_checks` read per file. Is each value filled a real value? Is each difference real, or the same thing printed another way? Which boxes are blank although printed on the BL? What did staff change after the checker filled it (`audit_log`)?
3. **Errors**: postgres and API errors of the last 24 hours, cron jobs, hourly Zoho and bank jobs.
4. **Speed**: slowest calls (average, p95). Target: nothing on Home over 1 second.
5. **Growth**: `audit_log` rows per day and how many change nothing.

## Learns without anyone (SQL 3040)
`bl_learn_daily()` runs every night at 1:20 AM IST in the database: it learns where each issuer prints each value, stops filling values staff removed, goes back over open BLs with blanks, and records the result in `bl_learn_runs`. Check that run's `error`, and `right_n` against `tested`. Shown in Settings > Documents.
It does not learn new wording rules or accept differences by itself: that is what this daily check is for.

## Rules
- A reader change needs a test in `tests/booking/bl-self-run.test.mjs` made from the real print, plus real ports and names that must still pass.
- A faster query must return exactly the same rows (compare before and after inside the migration).
- Never change a business rule, an access right or a figure as part of this check: report it. Old backup tables are not dropped without asking.
- After editing `src/lib/bl*.ts`: `node scripts/bl-shared.mjs`. The server reader (`bl-auto-check`) changes only when it is deployed again.

## Faults learned
| Date | Fault | Cause | Fix | Lesson |
|---|---|---|---|---|
| 25 Dec | Two BL checker runs failed, and two other jobs waited almost 2 minutes, during the release at 3:34 PM IST | The release changed tables while the every-20-seconds jobs were reading them, and they locked each other | None needed: the next runs were fine | Before a release changes tables, pause the frequent jobs and switch them on again after |
| 24 Dec | FPOD on RKSF2627000033 was "other than the Port of Discharge." | The small print of the MBL heading was read as the port; staff cleared it and the checker filled it again | Reader (`junk`), and `_bl_heading` in the database (3030) | A value staff clear after a fill is a sign of a wrong read: check these first |
| 24 Dec | 4,012 of 4,284 booking edits in 3 days changed nothing | The hourly Zoho job rewrote every open invoice; each rewrite recalculated its booking | Saves that change nothing no longer count (3020) | A job writes only what changed |
| 24 Dec | A deleted invoice was refused every hour | The Zoho job did not skip deleted invoices | 3020 | Jobs skip deleted rows |
| 24 Dec | Alerts timed out twice | It scanned those false edits, and read ticks once per container | 3020, 3030 | Look at what feeds a slow query, not only at the query |
| 24 Dec | "DO expired, containers not returned" stood on a booking with every empty returned | The alert looked at the date only; it never showed because no DO validity was ever entered | 3080 | When a field starts being filled, check the alerts that read it |
| 24 Dec | Pop-ups on a page card were see-through | Drawn inside the glass card | Modal is drawn on the page body | Look at pop-ups from the real screen |
| 23 Dec | Every staff tick on Kinetic NVOCC bookings failed | A guard read a column the table does not have | 2965 | Test guards on every table they are attached to, as staff |

## Open
- `tests/layout/no-glow` (test:full-width) and test:mnr fail on main too; the hr, staff-finance, signin and bank-match suites need a local Postgres, smoke and roles need test logins.
- A restore from the S3 backup has not been rehearsed.
- The server copy of the BL reader still has reader 8 without the 24 Dec heading rules; the database refuses those values meanwhile.
