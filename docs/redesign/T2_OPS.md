# Track T2: Operations lists (Duet B) — branch `redesign/ops`, migrations 0610–0619 (files only)

Read first: `docs/redesign/00_MASTER_PLAN.md` (shared rules) and `docs/redesign/RKS_REDESIGN_DEV_SPEC.txt`:
- section 3;
- screens 03, 04, 05, 06, 33, 34, 35;
- section 10, rows for Home, Tracker, Bookings and Filters.

Use the colour names from the master plan from the start. When `redesign/shell` has the T1-CP1 commit, merge it and use its shared components (DataTable, StatCard, Chip, Skeleton, LockPage, formatters).

## Do in this order

**03 Home**
- **Admin:**
  - counts: open bookings, on the water, free days ending, approvals;
  - Money at risk row: overdue receivables, unbilled shipments, detention exposure, agent SOA open;
  - "Needs your attention" list: POL = POD, free days ending, ETA moved, no SI before cut-off, rate not entered;
  - SOA status card;
  - Bookings by stage.
- **Staff:**
  - My open bookings, arriving this week, free days ending, my requests;
  - My day: steps due today in time order, each with a one-click action (Send, Plan, Mark done, Remind, Upload);
  - your bookings by vessel;
  - recently opened.
- The money row and SOA card **never reach staff**: don't even query them for staff.
- Placeholders, then draw once.
- Keep the existing Today list, warnings and TEU ring inside this layout.
- The rate tile shows the last rate with its date, in amber if it isn't today's.
- "Documents pending" counts bookings whose checklist is incomplete.

**04 Bookings**
- Views: All, Mine, Arriving this week, At risk, On hold, Closed, DSR view.
- Filters: import/export, status, port, agent, ETA.
- Columns:
  - booking + customer;
  - route (names, UN/LOCODE, import/export);
  - vessel + ETA;
  - containers;
  - status chip;
  - next step;
  - Profit (Admin only).
- Staff: default view Mine, no Profit.
- Columns chooser and Save view per person. 15 per page, newest first; the sort is saved per user.
- Test bookings are left out.
- The Hold reason shows on hover.
- The same customer name in different capitals is shown once (case-blind match).

**05 Tracker**
- A **list**, not stage columns.
- Views: All live, Imports, Exports, Not updated in 7 days, On hold.
- Columns: booking, route, vessel + ETA, current step "n of 27" (import) or "n of 25" (export), next step, last updated.
- Staff default to "owner me".
- Wrap the stage name; show container numbers on hover.
- Next step = the first unticked step of that booking's own lifecycle. T4 provides the import and export lists; until then use the current list.

**06 Free days**
- Counts: ending in 3 days, in detention, exposure USD (Admin and Accounts only), returned this week.
- Columns: container, booking, customer, terminal/CFS, discharged, free days, ends (the actual last free **date**), days left, exposure (Admin/Accounts), action (Chase, Plan).
- Staff see "picked up today" instead of exposure. Free days are per container.

**33 Hold modal**
- Reason* (required), note for the team, hold until (optional), Put on hold.
- No delete or cancel. The team is notified.
- Staff Hold goes through the existing approval.

**34 Close modal**
- Checklist: MBL, HBL, DO, offloading letter, all invoices raised, payment received.
- A reason* for a missing document.
- Staff → Send for approval. Closing with a document missing is Admin only.

**35 DSR**
- Customer picker. Columns: booking, their ref, containers, vessel, from, ETA, status, remarks.
- Email to customer (sending stays off), Download Excel, Columns. **No money columns ever.**

## Not yours
The booking detail pages (T3), finance (T5), the shell and settings (T1), access (T4).

## Done when
The build passes, the branch is pushed, and T2_NOTES.md is up to date.
