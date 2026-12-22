# Simple view for the MD, Capt. Khurana (RKS, Siddharth, 22 Dec)

His words: "for capt. rohit khurana, you can remove everything in the bookings, his bookings should only have a list of bookings, rows -
Booking date, Customer, shipper, line, agent, POL ETD, POD ETA and at last a button for Rates ( he should be able to add/see the existing Buy
Sell And incentive), he doesnt need to see anthing else in the bookings, mnr mai he just needs to see the ICD pendancy report, total teus for
Nhava Sheva and for ICD, you can remove the inbox for him, put invoicing there for him"; "hes the md, so he just needs to see the reports and
quickly search bookings to see their pol etd pod eta and put in the sell thats it".

## How it is switched on
- `memberships.simple_view` (SQL 2650): one switch per person and company, off for everyone. An Admin holds every tick, so a tick could not
  single out one Admin. It picks screens; it is NOT a permission. He stays an Admin and no row rule reads it.
- An Admin changes it on Permissions > the person > Simple view (`SimpleViewSwitch.tsx`). RKS Admins only. SQL 2650 switches it on for one login.
- `useSimpleView()` (`lib/simpleView.ts`) is the one place that decides. Before SQL 2650 the column is missing, so it is off for everyone.

## Live in two steps
MNR and the menu went live first, on his "Put it live" for those two (22 Dec, 4e568b2, SQL 2650 run, proof all ok). The bookings list is in the code but off (`SIMPLE_BOOKINGS_ON` in
`lib/simpleView.ts`) until he says yes to it: Bookings, a booking's page and Home's New booking button are as before for him until then.

## What he sees
- **Bookings** (`SimpleBookings.tsx`): the seven columns and a Rates button. Booking number under the date, port under each date. One search
  box: booking no., container, HBL, MBL, line booking no., names, ports, vessel, in any order. A row opens nothing.
  Booking date = Lifecycle step 1 "Booking request received", else the day the booking was added.
- **Rates**: `AgentRatesSection simple`: Sell, Buy and Incentive per container type. Same load, same `save_agent_rates`, one record. Payable to
  line and the rebate go back unchanged. The Buy check (Payable to line - Rebate) still shows and never blocks. Other customer charge lines
  (`ff_rate_lines`) are not in this window.
- **MNR** (`SimpleMnrPage.tsx`): TEU cards and `MnrPendencyReport icdOnly` (Ameya's report of 19 Dec, only routes going on to another place).
- **Menu** (`simpleNav`): Home, Bookings, MNR, Invoicing, Reports on the main row, no Inbox. The rest he may open stays (Enquiries, Finance, Control).
  Invoicing opens `/invoice-approvals` when the app has that page; the full Invoicing page is then "All invoices" under Finance.
  Without that page Invoicing opens `/accounts`. An old Inbox link opens the same place.

## TEU totals (`lib/portTeu.ts`), waiting for Siddharth to confirm
Import containers on open bookings (`rks_mnr_boxes`). 20 ft = 1, 40 and 45 ft = 2. Nhava Sheva = the booking ends there. ICD = the booking
goes on to another final place. Containers booked but not added yet count on their own line. A booking that ends at another port
(Mundra) is in neither total and has no card: he asked for the two only. A container with no size anywhere is reported, not guessed. Empties returned count while the booking is open.

## Links that used to open the full booking
`/freight/:id` (search, reports, notifications, warnings) opens the list on that booking with "Show all bookings". `/mnr-tracking/:id` opens MNR.
Home and Reports numbers (`?view=`, `?stage=`, `?kpi=report`) open exactly the bookings they counted. Home has no New booking button for him.

## With the invoice approvals branch (SQL 2660)
The two merge without a conflict. To show how many invoices wait on his main-row Invoicing, the inline link in `RksTopNav.tsx` needs
`{i.path === APPROVALS_PATH && <WaitingChip n={toApprove} />}` with `const toApprove = useInvoiceApprovalCount()` (tried, works).

## Checked and not checked
Type check, lint, full build and 25 test suites pass (`tests/mnr/simpleView.test.mjs` is new). Seen on made-up bookings in light, dark and at
390 px; an Admin and a staff login keep their usual screens. NOT checked: SQL 2650 on the live database, his real login, real bookings, and the
three suites that need a live test login (booking read-back, smoke, roles).
In the full Rates tab the "Should be" hint uses `text-warn`, which is not a colour of the theme, so it shows black, not amber. Left as it is.

SQL: `2650_rks_simple_view.sql`, `2650_proof.sql`, undo `2650_undo.sql`.

## On a phone (his words, 22 Dec: "you can make the mobile version a little more organised")
- Bookings: one short card per booking (`phoneCard` in `DataTable`, used by this list only): number, date and customer with Rates beside them,
  shipper, POL ETD to POD ETA on one row, line and agent at the foot. Three whole cards at 390 px. The top search is hidden on this page on a
  phone, because the list has its own.
- Rates: each figure is one row (name left, box right), totals in a column, Save across the full width.
- MNR (`icdOnly` only): route blocks with counts to press and one card per container with the dates that are set, in place of two wide tables.
  Status chips scroll sideways, filters sit two by two. Everyone else's pendency report is unchanged.
