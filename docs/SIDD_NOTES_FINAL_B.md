# Final build, Part B: Bookings list, booking top and Overview, Shipment, Lifecycle, Tracker

Source: RKS ERP final decisions (14 Dec 2026), sections "Bookings list", "Booking page > Top section and Overview tab", "Shipment tab",
"Lifecycle tab" and "Tracker". Branch `claude/rks-final-b-5k0loz`, from main 230da1f. No SQL was applied anywhere; files only.

## Bookings list
- Opens on "All open", closed hidden until picked: done. Note: Ameya's commit ffa6b3d (14 Dec, after the walkthrough) made "All" the default; Siddharth's decision says "All open", so "All open" is the default and "All" stays as an option.
- Order by date added, newest first, then booking number for bulk-imported rows with one added time: done (added minute, then booking no.).
- 50 rows per page: done (the list's own page size key, so other tables keep 15).
- Next step column with a very small progress bar: done (4 px high, 56 px wide).
- Counts under the heading clickable: done (open, arriving this week, on hold). "Mine" count removed with the Mine filter.
- Filter bar on one row: Show, Sort, Import/Export left; Customer, POL, POD, Line, Agent, Status, ETA middle; Columns and "Clear all" right: done.
- "Booking party / Customer" filter renamed "Customer": done.
- No At risk tag on a closed booking: done (list already; header now too).
- shippingdesk.in/bookings opens the Bookings list: done (/bookings goes to /freight on RKS, /nvocc elsewhere; no access screen).
- Everyone owns every booking; Mine filter and mine count removed: done (an old ?view=mine link opens All open).

## Tracker
- Tracker page removed: done. /tracker now opens Bookings (stale, hold and closed views carried over; anything else opens All open). The page file OpsTracker.tsx is deleted. The menu item is Part A's (sidebar), not touched here.
- "Not updated in 7 days" and "On hold" in the Bookings Show list: done.

## Booking page, top section and Overview
- "Close needs: ..." line moved into a hover on Close booking: done (hover text on the button, also when it is greyed out).
- Hold asks for a short reason and the reason shows on the booking: done (one short field, 120 characters, suggestions from the usual reasons; the reason already showed on the booking).
- Reuse booking moved into the More menu: done (RKS booking page; the old booking page keeps its button).
- "Owner: Documentation" tag removed from Next step: done.
- Next step Due = that step's own planned date, or "No date set": done (no more "(POL ETD, no date set)"; a past date shows "(late)").
- Full party names wrapped onto two lines: done (Parties card; ports and vessel too; full name on hover).
- FPOD and FPOD ETA as well as POD ETA when FPOD differs: done.
- Free days end date next to the number: done ("14, end on 24/12/2026"; before arrival it is worked out from POD ETA, or FPOD ETA when FPOD differs, and marked planned).
- "Work on this booking" section and Assign to removed from Overview: done.
- "Sea FCL" tag stays in the header: done (unchanged).

## Shipment tab
- FPOD ETA next to FPOD in Routing: done (every sea booking; it was export only).
- Net weight warning per container, only above 30,080 kg: done (booking weight divided by its containers; the container editor checks each container's own weight). Booking 009 (13 containers, about 25,400 kg each) no longer warns.
- Days of credit taken off the booking: done (Shipment tab and the new booking form; a new booking saves 0 as a staff booking always did; the customer master keeps it).
- Arrival card shows "Arrived at POD" and "Arrived at FPOD": done (read from the ticks of Discharged at POD and Arrived at FPOD; FPOD only when the booking has that step).
- Lifecycle "Choose date" becomes a date icon and the Done button goes: done (see Lifecycle).
- Port of receipt and POL both stay, POL ETA stays on imports: done (unchanged).
- Skipped here on purpose: "DO valid upto" moving to the Arrival card is in the Container info section (Part C), so Part C does it.

## Lifecycle tab
- Generic "Files: none yet / Upload files" line removed from every step; document steps keep their own named upload: done (MBL, HBL and their drafts, freight certificate, arrival notice, DO).
- Yellow "Late on... Press Done" bar removed; a late date shows red with "late": done.
- "No date set." line removed: done (the empty date icon shows it).
- Help line "Each step has a date and a tick..." removed: done.
- Date icon in place of "Choose date / Change date", no Done button, the round tick ticks the step: done (Close shipment still opens its small form; the "Mark next step done" button at the top stays).
- Planned dates fill from the booking and follow its changes: done in SQL 1122 (On board from ETD, POL ETA confirmed from POL ETA, Discharged at POD from POD ETA, Arrived at FPOD from FPOD ETA; export ETD and On board from ETD). A date someone picked on the lifecycle is only replaced when the booking date itself changes. Ticked steps keep their tick date (POL ETA confirmed and ETD confirmed keep today's rule of following the booking).
- No auto-tick from uploads: done in SQL 1120 (upload still fills an empty step date). Automated ticks stay: booking created, invoices pushed, payments, container dates.
- A section with every step ticked folds to one line ("Booking and documents 6 of 6"), tap opens it: done (a "Fold" link folds it back).
- Empty drop off takes a date per container and ticks itself once all are back: already in place (container date grid; SQL 0522 ticks the step when every container has a date that has come). No change needed.
- Payment received ticks itself once the customer's invoices are fully paid: already in place (SQL 0273: ticks when the booking's locked Tax Invoices are fully received). Partly: Debit Notes are not counted in that check today; left as is.
- MBL/HBL draft and confirmation auto-ticks on upload removed: done (same SQL 1120).
- "Arrived at FPOD" step for bookings whose FPOD differs from POD, free days and detention from that date: done in SQL 1121 (step) and 1123 (free days). The Bookings list counts and the booking page agree (the step is left out of both when FPOD = POD).
- Not taken (his choice): who ticked on hover.

## SQL (apply in this order, after 1019; none applied)
1. 1120_rks_no_tick_from_uploads.sql
2. 1121_rks_arrived_at_fpod_step.sql
3. 1122_rks_planned_dates_from_booking.sql
4. 1123_rks_free_days_from_pod_or_fpod_arrival.sql
5. 1120_proof.sql (read-only checks, run after)
Each file checks today's function text before it swaps anything and stops if the text differs. All four were run on a throwaway local Postgres with a stand-in schema (not Supabase) to check they apply and behave.
Edge functions to redeploy: none.

## Checks run
- tsc, oxlint (0 errors), vite build, and the offline tests (pdf, invoice, receipts, home, soa, export, kinetic) pass. The smoke, readback and roles tests talk to the live database, so they were not run.

## Pushes
- PUSHED 496cf34 (Bookings list and Tracker)
- PUSHED e3fce8d (booking top, Overview, Shipment, Lifecycle screens 3257de4 and SQL 1120-1123)

## Line booking number warning (Part E's check, placed by Part B)
- Shown right under Line booking no. on the Shipment tab (ShipmentView.tsx, skips the booking itself) and in the reuse booking form (RksBookingWizard.tsx). The new booking form (NewBooking.tsx) has no line booking no. field, so it fills on the Shipment tab after create.
- LineBookingNoWarning.tsx and src/lib/lineBookingNo.ts are byte-identical copies of Part E's files (claude/rks-final-e-5ohm73 5e6daa7), so either merge order is clean. Shows nothing until Part E's SQL 1183 (rks_line_booking_no_used) is applied. Warns only; 0710 still refuses a repeat among ongoing bookings.
- Part E's one-line FreightPage.tsx change only touches the old non-RKS bookings page (DSR chip from ?view=dsr). RKS and Kinetic use OpsBookings, which already opens DSR from ?view=dsr. No overlap with Part B.
- PUSHED 2026-12-14T20:32:32Z: line booking number warning placed (commit 0fb5b2a).

## 15 Dec: transhipment vessel shown once
- Siddharth: a transhipment vessel showed twice. It was listed in Routing's "Vessels, in voyage order" and again in its own "Transhipment vessels" card. Now there is one list, in Routing: main vessel first, then each transhipment vessel in order, with ETA at port, ETD, POD ETA, FPOD ETA, Edit and remove on each transhipment row, and "Add transhipment vessel" above it (or alone when there are none). The separate card is gone. No SQL.
- Nothing else reads ff_tranship_vessels (no print, export or DSR column), so nothing else shows it twice.

## Merge check (15 Dec, trial merges on a scratch copy, nothing pushed to main)
Order A, B, D, E, C still holds. Expected small conflicts, each "keep both sides":
- A then B, src/components/ops/OpsBookings.tsx: keep A's `stageOnly` line, its stage filter line and its "Showing live bookings at the stage" note; drop `const me` and the `mineOnly` filter (B removed Mine).
- B then E, src/components/list/Pager.tsx: one usePaging with B's `start` parameter and per-start key; E passes 50 for Parties, which works the same.
- B then C, RksBookingPage.tsx: keep both imports (B's BookingActivity line and C's import; drop WorkPanel only if C no longer uses it). ShipmentView.tsx: keep both imports (LineBookingNoWarning and DoValidNote) and C's DO valid upto lines.
- C also conflicts with A in src/pages/SettingsPage.tsx (not Part B).
- Easiest: once A is in main, B can be rebased on it and pushed again so it merges clean.
- PUSHED 2026-12-15T03:20:13Z: transhipment vessel shown once (Routing list).

## 15 Dec: every picker can go back to blank
- Siddharth: a value picked by mistake could not be blanked again. Shared pickers now take `onClear` (MasterPicker, PartySearchField; PortSearchField always): a × at the right of the box while a value is set, Backspace in the empty search box clears it, and a "None (leave blank)" row at the top of the list. Pieces in src/components/ui/ClearPick.tsx and src/lib/clearPick.ts.
- Wired on: Shipment tab (every master and party field, vessel, terminal already had a blank), new booking form (customer, agent, POL, POD, FPOD, line, vessel, container types), reuse booking form, quotation customer, purchase invoice vendor, invoice customer, agent's linked party, voyage POL and POD, the older booking page's container type, customer commercial ports.
- Plain dropdowns on the booking (SelectF) always have a "Not set" first row now; the reuse form's Incoterm has one too. Mode has none: ff_shipments.mode is NOT NULL and sea or air decides the whole form.
- Clearing saves blank or null. A field the save needs is flagged by the existing check (e.g. invoice Save stays off with no customer, container type shows "every container needs a type"), never a block on clearing.
- Not wired: search-only pickers that store nothing (party merge, approvals merge), and the old NVOCC wizard's vessel and vendor search (not used on RKS or Kinetic). No SQL.
- Other parts A, C, D and E are already in main; no open branch touches these files.
- PUSHED 2026-12-15T09:47:14Z: pickers clear back to blank.
