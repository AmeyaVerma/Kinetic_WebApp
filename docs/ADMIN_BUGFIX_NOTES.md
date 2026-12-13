# Admin bug fixes: Rohit and Seema testing (13 Dec 2026)

Branch `claude/rks-kinetic-admin-bugfixes`, one commit per bug, started from main at 6b217e7.
Source list: the 48 bugs found testing RKS Global and Kinetic Line as two Admins.

## SQL to apply, in this order

Run each file's `_proof.sql` straight after it. Every proof runs inside BEGIN … ROLLBACK and changes nothing.
The screens work before these are applied; the fixes below simply take full effect once they are.

1. `0943_mark_booking_test.sql` (bug 4: mark a booking as test data)
2. `0944_work_done_clears_bell.sql` (bug 32: closing work clears its bell entry)
3. `0945_fin_estimate_rate.sql` (bug 9: estimate profit at the latest rate)
4. `0946_readiness_counts_and_guards.sql` (bugs 10 and 13: readiness counts and renamed guards)
5. `0947_msds_alert_non_haz.sql` (bug 15: MSDS alert only for hazardous cargo)
6. `0948_step_reminder_names_and_undo_date.sql` (bugs 35 and 36: undo clears the done date; reminders keep step names as written)

Nothing was run on Supabase from this branch.

## Choices made without asking (simplest safe option)

- **Bug 3 (profit includes rebate): skipped.** profit = sell + rebate − buy is the documented rule (docs/FINANCE_NOTES.md, line 53). Question for the owner: should the rebate stay in profit?
- **Bug 4 (delete a booking):** no hard delete. An Admin can mark a booking (and its party) as TEST from the More menu; Reports and the counts already leave test rows out. Needs 0943.
- **Bug 16:** the red bell number is the "needs you" count by design; the bell now says so and shows only the open company's notices.
- **Bug 25:** "New HBL draft" now asks which NVOCC booking and opens its Documents tab, where the draft is made. Bookings that already have an HBL are listed last.
- **Bug 33:** "Issue CAN" is no longer offered as work on an Export booking.
- **Bug 34:** the header now says "X of Y steps done" beside the next action, instead of "Step 3 of 29: <name>", which read like the wrong step.
- **Bug 35:** Undo also removes the done date the tick set, but only when nothing else changed it since (the 0948 guard). A planned date typed earlier is kept; a planned date that the tick overwrote can't be restored.
- **Bug 39:** both unbilled counts are kept but each card now says what it counts (Invoicing: every booking with no Tax Invoice; Home: only sailed or later). Question for the owner: which rule should both use?
- **Bug 41:** the Overview tab shows from the start for Admins while the server check runs (the page is Admin only).
- **Bug 44:** vessel and voyage show once when the vessel field already contains the voyage. "Enquiry from shipper" as next step is correct for an export booking with no ticks; the real fix is ticking those bookings (data).

## Could not find in code (needs a browser check)

- **Bug 25, table flashes back to Loading:** the list is never reset to loading in code. Check in a browser.
- **Bug 30, stale next-action bar:** the bar re-reads on every tick; Seema could not repeat it. Likely timing.
- **Bug 40 / 28, stray "0" at the bottom of Reports:** no stray numeric render found in the Reports code. The last thing on the Owner view is the "Where the bookings stand" tiles, where Cancelled shows 0 (see bug 12: booking 039 is On hold with reason "Cancelled"). A screenshot of the stray 0 would settle it.

## Server items for the DEV

- **Bug 14:** `can_see_access_overview` 404 means migration 0910 isn't applied. The 400/500/409 errors on ff_shipments, save_ff_step, untick_ff_step, tick_ff_step, rks_agent_list_stats and push_subscriptions need the server logs; the parties `select=id,name` error is fixed in code (bug 18).
- **Bug 16:** Kinetic shows 404s for rks_agent_booking_stats, rks_in_transit and rks_bookings_by_month: those RKS functions aren't on the server, or aren't granted.
- **Bug 46:** re-issuing an older CRO that has no size group may not void the old one on the server. Worth a check.
- **Bug 47:** approval reminders are re-fired by the server with a new "waiting N days"; the bell now shows each once. The duplicate hazardous approval on KLF2627000001 is two rows in the approvals table.

## Data fixes for the DEV (not code)

- **Bug 4, 28, 43:** flag the TEST-CLAUDE booking and party, and "TEST Kinetic 10B", as test (is_test) so Reports and the Bin check leave them out. After 0943, an Admin can do this from the booking's More menu.
- **Bug 9:** only booking 053 has a profit month in this financial year.
- **Bug 10:** Settings counts profiles in the home company; Users counts memberships. Same people, different rule.
- **Bug 12 / 28:** Import TEU is 0 because 293 containers have no size. Cancelled is 0 because 039 is On hold with reason "Cancelled"; set it to Cancelled if that is what happened. Kinetic counts NVOCC bookings in the separate NVOCC tab.
- **Bug 13:** the guards exist under new names; run the 0946 proof to confirm.
- **Bug 20:** 026 has 44HC on the list and 40HC on the booking: the booking and its container lines disagree. Fix the record.
- **Bug 21:** 026 has two BL numbers (an old KLHBL number and a new KLMTD draft). Keep one.
- **Bug 24:** shipper, consignee and commodity "f"; 030 and 028 have no route; May 2025 ETDs still Booked.
- **Bug 25:** mixed HBL numbering; 030 has two drafts. Void one.
- **Bug 26:** all 344 boxes have no recorded state, so they show "State not known"; the type filter lists only the types present; the Mundra depot is filed under Bandar Abbas.
- **Bug 37:** agents show "Needs review" from their review_status; no agent has a country, so the country list is empty.
- **Bug 38:** the Agent tag count (12) is parties tagged Agent; the Agents page (9) is the agents master.
- **Bug 44:** Oct and Nov ETAs still Booked at step 0 need ticking; 039 has no route.

## Checks

The npm packages were not installed on the build machine (the lock file is out of step with package.json), so `npm run build` and the tests in tests/ have not been run on this branch yet.

## Retest on 13 Dec (Seema and Rohit, live site, view only)

Code fixed on this branch after the retest:
- **Bug 2:** the Status, Agent and other quick filter lists on Bookings opened under the table's sticky header, so most choices could not be clicked. They now open above it, and each list's counts follow the other filters.
- **Bug 22:** a Kinetic NVOCC booking still showed the 18-step milestone list on Overview beside the box-based strip. The list is left out when the box-based status is on.
- **Bug 27:** the free days row now says which value is for standard boxes and which for special boxes.
- **Bug 29:** an approval for a new master entry with every field empty now says "a new entry with no name filled in", on Approvals and on Kinetic Home.
- **Agent rates:** request and rate dates now show as dd/mm/yyyy.
- **Rohit only:** Home said "Good afternoon, Capt." because his name starts with a title. Names now skip titles such as Capt. and Dr.

Still data, not code:
- **Bug 20:** 026 is 44HC on the list and 40HC on the booking.
- **Bug 21:** 026 shows HBL KLHBL250026 in the header and a KLMTD2627000015 draft under Documents.
- **Bug 25:** 030 still has two HBL drafts; numbering is mixed.
- **Bug 28:** "TEST Kinetic 10B" is still counted in Reports until it is flagged as test.
- **Bug 29:** three Pending "add invoice items" requests from the TEST documentation, finance and ops logins have every field empty. An Admin can reject them.
- **Bug 46:** 026 shows three older CROs, each with no size recorded.
