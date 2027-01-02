# claude/project-thread-9zu5gq: old ERP, Kinetic 2026-27 (bookings and House BLs)

**LIVE since 2 Jan 2027, 1:06 PM IST.** Siddharth asked the session that built it to run it ("you have my approval to push it yourself, do it from here"). SQL 4110 and the data are both in: do NOT run them again. Nothing is left for the release session to put live; the branch only brings the files and this note. Counts as tested: 219 values, 30 sailings, 4 bookings, 51 issued, 15 drafts, 4 cancelled, nothing left alone. Checked on live after the run: all 66 BLs and every booking field match the tested copy, all triggers on, RKS bookings unchanged, no notice, mail or approval from it, next numbers 000550 and 069.

Siddharth approved the load list on 2 Jan 2027. Kinetic only. No website change, no edge function.

**This repository is public. The data is not in it and must never be committed.** SQL 4110 only makes the tool. The data is one private file, `kinetic-26-27.private.sql` (md5 `4a57198270cfaf7a8d52667a4dea626c`), in the files of the RKS ERP channel under `old-erp-migration/load/`. Siddharth attaches it to the release session.

**What changes**
- 66 House BLs with their old number and wording: 51 issued, 15 drafts. Seven "Dated" ones come in as Original.
- 4 bookings that were missing (065 to 068) with their containers.
- On the 64 bookings that are there: customer, free days, sailing date, House BL no., agents and a few more, as on the list. Where Kinetic is the agent itself no agent is saved (3545).
- 4 trial draft BLs on 063 and 064 become Cancelled.
- Next House BL 000550, next booking 069.
- Not in it: sales invoice 123 (its lines are still to come), and nothing for Zoho.

**Database:** 4110 (table `_old_erp_before`; functions `_old_erp_load`, `_old_erp_undo` and five helpers, for the database owner only). Then the private file, in one transaction.

**Order**
1. SQL 4110.
2. `psql -1 -v ON_ERROR_STOP=1 -f kinetic-26-27.private.sql`. It answers with counts: 219 values, 30 sailings, 4 bookings, 51 issued, 15 drafts, 4 cancelled, and `left alone`: what staff changed since the list, which is kept and goes back to Siddharth.
3. No new Kinetic booking or BL should be made before this runs. If 065 to 068 or one of the BL numbers was taken, it stops and changes nothing.

It holds off writes to `bookings`, `bls` and `booking_containers` for about a second. The guards and notices on these three tables are off inside that transaction only; the audit log stays on. No mail, notice or approval goes out.

**Tested** on a local copy of Kinetic's live data with all tables, functions and triggers (2 Jan):
- All 308 changes of the list compared one by one: 251 as listed, 57 where Kinetic is its own agent, 0 wrong. No other field moved.
- All 66 BLs: text, type, date and booking compared with the old ERP's pages, and printed through the app's own BL layout.
- No notice, mail or approval made; every trigger on again.
- Afterwards, with all rules on: staff saves keep the dates; an issued BL is locked; a draft can be edited; an old number cannot be used again; the next numbers are 000550 and 069.
- A value changed by staff since is left alone; a number taken since stops it; a second run is refused.
- Undo: every table is the same as before, byte for byte.

**Not tested:** the live site signed in.

**Undo:** `select public._old_erp_undo('26-27');` or `4110_undo.sql`, which does it first. It stops when somebody has worked on a loaded BL or a new booking since. A value staff changed after the load is kept.
