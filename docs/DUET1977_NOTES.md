# Duet 1977 notes: booking and lifecycle clean-up (screen side)

Siddharth's manual-test items, numbers are his. Branch claude/project-thread-ljlrkg. SQL range 0900-0909 (files only, never run here).
Questions are written here with the choice made, so nobody has to wait.

## Block C: booking form

### 44 POL = POD and POL vs Origin
- New booking already refused POD = POL (message under POD, Next and Confirm stay off) and sets the origin to the POL, so it always matches.
- Booking page (Edit, Shipment tab): the POD box now says "POD cannot be the same as POL." while editing, and Save refuses it.
- Choice: "POL must match Origin" is read as the port of receipt (origin) and the POL must be the same port. An Admin who changes the
  POL moves the origin with it when the two were the same. Picking an origin that is not the POL shows a message under both boxes and
  Save refuses it. Old bookings whose origin already differs (inland receipt) are left alone until someone changes the origin.
- Question: a non-Admin's POL change waits for Admin approval and the approval function cannot change the origin (it is not in its
  allowed list). So after approval the origin can differ from the new POL. Left as is; DEV may add origin to the approval's columns.

### 57 + 135 Discard draft, number only on final save, Settings preview
- New booking has a Discard draft button (asks once, deletes the draft row, closes). Drafts already had no number; the form now says
  the number is given only on Confirm. The booking page opens on Confirm with the database's number.
- Settings > Booking numbers reads the live counter (document_sequences, series ff_shipment, this financial year) and shows the next
  number. No SQL needed: staff and Admins can already read their company's counters. If the read fails it says so and shows the format.

### 153 Trim spaces on save
- Booking page Edit / Save trims every text value it saves (only spaces = empty). New booking trims every name, number and note on Confirm.
  The hazardous and customs boxes trim too; the remark cells already did. Old rows are DEV's clean-up.

### 41 / 73 / 80 Container size and type required
- New booking, Sea FCL: Next and Confirm stay off until there is at least one container and every container has a size and type;
  a line above the list says so. Quick add already refused an Add without a type; the booking page's container editor already
  required a type. LCL and Air need no containers.
- Choice: the older reuse form (Reuse booking) is left as it is; DEV 26 owns the clean Reuse.

## Block D

### 59, 60, 61, 63, 76, 77, 78, 88, 89 One step helper
- New src/lib/stepProgress.ts works out the step count, the next action and the current step from a booking's own list and its live
  ticks (required steps only, Not applicable steps out of the total, next = first required step with no tick, in lifecycle order).
  The booking header, the Lifecycle tab, the header ship, the Overview fact, the Bookings list and the Tracker all use it, with the
  same words: "Step 3 of 24" (steps done) and "Next action" / "Next step" = that step's name, "All steps done" when finished.
- The header said "Step done+1 of total" and the Tracker "Step done of total"; both now say steps done.
- Lists read the same step list as the booking page: no SI steps on an import, and the invoicing steps only for people who may see
  them (the booking page's ff_steps_for leaves them out for the rest). Ticks marked Not applicable now count as on the booking page.
- "Late" names the step: header "Late on <step>: planned for dd/mm/yyyy" when the next step's planned date has passed; the RKS ship
  line and its bubble say "Late on <step>: nothing ticked for N days" instead of "Overdue Nd". Bookings list (Next step column) and
  Tracker add "Late on <step>" for bookings not updated in 7 days. Kinetic and Fedrex keep "Overdue".
- Lifecycle tab: the late prompt under a step keeps the step name and no longer repeats Done / Change date; each step has one
  Change date and one Done button (the date button always reads Change date).
- Work on this booking: open work comes first in lifecycle order (step items by their place in the list), then the rest by due time;
  "Which step" is picked from the booking's own list; an overdue step item says which step.
- Choice: "late" in lists still means not updated in 7 days (the stage engine and ETA alerts are DEV 26's).

### 62 Mark next step done only in Lifecycle, with a confirm
- The button is gone from the booking header; the Lifecycle tab keeps the one "Mark next step done". Pressing it shows a line
  "Mark <step> done with its planned date / today's date?" with Yes, mark done and Cancel. Ticking, the green tick, untick at once and
  undo are unchanged. Close shipment still opens its own date and note form.
- Left alone: the older booking page (FfDetailPage) still has its own button; it is not the RKS booking page.

### 72, 74, 75 CRO / DO by direction, checklist, Generate
- Container info: the CRO validity box shows only on Exports; the DO validity box was already Imports only.
- Document checklist: already built per Import / Export (spec section 6 lists). Added a guard so a slot marked for one direction
  never shows on the other (CRO file export only; DO, CAN, freight certificate, CLP, offloading letter import only). The lists themselves
  are unchanged (Siddharth's 12 Dec decisions).
- Generate on the checklist stays off, with a one-line hint, until it can be made: arrival notice needs MBL, HBL, Invoice + packing
  list, POD ETA and POD; freight certificate needs an MBL or HBL no. and at least one container. Once issued or drafted, Re-issue /
  Open draft stay on. The arrival notice card above already locked its button with the list of what is missing.
- Choice: the freight line and freight terms the certificate also needs are still checked inside the dialog (they live in Rates,
  which staff may not read here).

### F43, F44, F60 Step names, Port in, KEEMB
- F43: "Containers discharged at FPOD" shows as "Discharged at POD" on the Lifecycle tab, header, lists and Tracker, and the
  container date column reads "Discharged at POD". Screen names only; the master row keeps its name (DEV may rename it).
- F60 (sailing): the sailing step reads "On board / sailed" (import and export). On an import it now comes at the end of the sailing
  block, right after "POL ETA confirmed" (it sat before it). Export's sailed step already ends its block. Screen order only.
- F44: SQL 0900_import_no_port_in_step.sql (+ 0900_proof.sql) switches off the import "Port in" step for RKS; nothing deleted, old ticks
  and dates stay. Until it is applied the step still shows, because the database still needs it before Close shipment.
  The import container dates no longer have a Port in column (the step's own date grid still works until 0900 runs).
- F60 (KEEMB): the Bookings list and Tracker show port codes as five capitals, cleaned of spaces or dashes ("ke emb" -> KEEMB), and when
  a booking has only the port text (no master link) the code is found by the port's name or from a code in brackets.
- Question: I could not see the live data, so I don't know exactly how KEEMB was shown wrong. Choice: the cleaning above covers a
  code saved with a space or lower case and a booking saved without the port link. If it is something else, tell me the screen.

### 40 / 53 / 152 No "(optional)" in stage labels (labels only)
- The stage, next step and last step a booking carries (lc_stage, lc_next, lc_last_step) are shown without "(optional)" everywhere
  they are read: bookings list and filter, Overview stage, Tracker, DSR, header ship, customer page, Activity log. The Lifecycle tab
  already showed names without it (and marks optional steps once with a small "optional" tag, kept).
- Not built: the stage engine (stage from ticks and dates) is DEV 26's. The master names still end in "(optional)"; DEV may rename.

### N7 BL number duplicate warning
- Already live: the booking page warns under MBL no. and HBL no. when another booking has the same number (on leaving the box).
  The words now follow the container warning: "HBL no. X is also on the booking Y."
- SQL 0901_bl_no_duplicate_guard.sql (+ 0901_proof.sql): the same pattern as 0710 for container, Line and Agent booking numbers.
  Save is refused when another ongoing booking has the same HBL no., or the same MBL no. outside one consolidation (a parent and its
  children share the master BL). Old rows are left alone; only an added or changed number is checked. Does not need 0710.
- Until 0901 is applied the warning still shows; Save is not refused.

## Answers from Ameya
- 12 Dec (replaces the earlier "staff can only see sell rates" note): "Just hide sell rates". Staff must not see sell rates, quoted
  sell, buy, rebate, profit or credit days. Admins see everything as before.
- Hidden from staff in this change (RKS only; Kinetic and Fedrex unchanged):
  - Booking page, Invoicing tab: the staff invoice no longer prefills from the booking's sell rates. Admins still prefill from the
    Rates tab.
  - Invoicing panel: "Start from approved rates" (reads the sell lines through rks_approved_sell_lines) and its on-hold hint now show
    for Admins only.
  - Old booking form (RksBookingWizard): the sell rate lines editor shows for Admins only; staff see "Rates are added by an Admin
    after you save." Special handling stays for everyone.
  - Old detail page (non-RKS screen): removed the dead RKS staff prefill that read sell rates.
- Already hidden before this change: Rates tab and Money card on the booking page, rates step on the new booking form, RKS bookings
  list and export (no sell column). The Freight certificate reads ocean freight sell lines, which the database already returns only to
  Admin and Accounts. No SQL needed.

## Bookings list filters and sort (12 Dec)
- The big filter card is gone. One slim row of small buttons sits in the list's toolbar next to Show and Sort: Import/Export (All /
  Import / Export), Booking party / Customer, POL, POD, Status, Agent, ETA (one from / to range with the shared dd/mm/yyyy box) and Line.
  Each opens a small popover with a search box (when there are more than 6 choices) and a tick list with counts. On a phone the row
  scrolls sideways and the popover opens as a bottom sheet. Active filters show as removable chips with "Clear all"; "Filters (n)" at
  the top shows the count and hides or shows the row.
- Booking party / Customer is one filter: the booking stores the customer and the booking party in the same field (booking_party_id,
  with customer_name). Ameya (12 Dec): the customer is not the consignee; the booking party may or may not be the consignee. The filter
  lists the parties by their name in the Parties master, read only for the parties the listed bookings name (id and name). Choices come
  only from the bookings in the current view (company list, RKS only). The read names its columns (adds booking_party_id, falls back
  without it if missing). No money columns are read.

- Sort: "Booking no., biggest first" (numbers compared as numbers) is the default; Newest first, Oldest first and POD ETA stay.
- Filters, sort and tab are kept for this browser tab when a booking is opened and the person comes back. "Save this view" saves them
  (lists of choices). Views saved before (one value per filter) still load; the old Customer value becomes Booking party / Customer.
- No SQL.
