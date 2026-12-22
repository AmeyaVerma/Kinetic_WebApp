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
- **MNR** (`SimpleMnrPage.tsx`): TEU cards, TEUs per customer and `MnrPendencyReport icdOnly` (Ameya's report of 19 Dec, only routes going on to another place).
- **Menu** (`simpleNav`): Home, Bookings, MNR, Invoicing, Reports, Finance. Nothing else (see "Staff work off his pages").
  Invoicing opens `/invoice-approvals` when the app has that page, else `/accounts`. An old Inbox link opens the same place.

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

## Recent bookings over the list, TEUs per customer on MNR
His words, 22 Dec: "let his cards show, open bookings, total no of containers per customer, and recent 5 bookings card so he can open"; then "remove the
open bookings, move teus per customer to bookings, add an option for monthly and overall wherever tues per customer is overall"; then "actually move
teus per customer to mnr". So Bookings keeps the last five bookings only (`SimpleRecentBookings.tsx`, one row; a phone scrolls it sideways) and the
Open bookings card is gone. A recent booking opens its details over its rates; the row steps aside while a search, a filter or a link narrows the list.
`CustomerTeuCard.tsx` stands on his MNR page beside the Nhava Sheva and ICD totals, counted by `teuByCustomer` in `lib/simpleBookings.ts`:
- TEU by the rule Reports uses (`reports/ops/teu.ts`, 20 ft = 1, 40 and 45 ft = 2), set on every booking by `loadBookings` (`teu`, `unsized`).
- Monthly or Overall (`PeriodPick.tsx`). A booking's month is its booking date: Lifecycle step 1, else the day it was added.
- Overall is every booking on the ERP, open and closed, not cancelled. Counting open ones only would shrink a past month each time a booking closes.
- A customer opens the bookings counted, on Bookings (`?customer=`, and `?month=` for one month). Back returns to MNR with the same choice.
It counts more than the two totals beside it, so the card says so. Live, 22 Dec, read only: Nhava Sheva 124 + ICD 150 + other ports 13 (not shown)
= 287 TEU of imports on open bookings; + 7 exports = 294 open; + 45 on 6 closed bookings = 339 overall.

### Where else TEUs per customer shows in RKS
| Place | Monthly and overall |
|---|---|
| Reports > Overview, Top customers by TEU | New: the same choice on that card, RKS only. Overall is the financial year chosen above. A customer or See all opens Customers on that month |
| Reports > Customers | Had it: Year totals or Month on month, and From / To month |
| Reports > Report builder | Had it: date range, and Month as a field |
| Finance > Reports > Customer profitability, GP per TEU by customer; Finance > Sales by customer | Had it: the period box (this month, last month, year, own dates) |

## Needs you today (his words: "should only get invoicing approvals on needs you today, also if a freight invoice is not made and sent in time(11days before)")
`lib/simpleTodo.ts`: invoices waiting for his approval (0 and nothing asked until the approvals page is in the app) and freight invoices not sent
in time, the same bookings as Ameya's card (`lib/freightDue.ts`: 11 days before ETA at POD, imports and exports). Open lists them on Bookings
(`?view=freightdue`). No USD rate box and no "All bookings" link there.

## Staff work off his pages (his words: "all clerk/staff work you can remove from his pages")
`lib/simplePages.ts` lists the pages he keeps; any other address goes to the nearest kept page (`Layout.tsx`). His Admin rights are not touched.
| Stays | Off |
|---|---|
| Home figures, Arriving or sailing, Freight invoices not raised, Containers at destination, ICD pendency, Money, Exchange rate (figure only) | Add enquiry, New booking, To be filed on ODeX, Job orders, Zoho, Missing on open bookings, proforma and unbilled rows |
| Bookings, Rates (sell, buy, incentive), MNR, Invoicing, Reports | Enquiries, Inbox, SOA, Master data, HR, Permissions, Settings |
| Finance: Overview, Sales register, Receivables, Purchases, Payables, Bank (reading), Reports, Profit, Booking profit, Sales and GP | Taxes and Form 16A, No-dues, Zoho by booking, Line freight, bank matching and syncing, Zoho and bank matching cards |
| Bell: invoice approvals, credit and debit notes to approve, mentions | Warnings, My to-do, every other notice, No-dues reminder bar |
| Profile: My settings, Help, Report a problem, Log out | My page, My requests; Parties in the search |
Phone push notifications are sent by the server by each person's own notification choices, so this does not change them.

## Sort and filters on his bookings (his words, 22 Dec: "add these filters in capt khuranas bookings")
Sort, All / Import / Export, Customer, Shipper, POL and POD (`SimpleBookingFilters.tsx`, rules in `lib/simpleBookings.ts`). The full list's own
controls (`OpsFilterBar`), several choices each, every filter and the search together; counts follow the other filters. View and Columns stay off:
they belong to the staff list. On a computer they are one line under the search. On a phone a Filters button beside the search opens two rows and
shows how many are on, so the list starts where it did. Recent bookings steps aside while a filter is on. Back returns to the list as it was left
(`useBackState`); a fresh open from the menu starts with no filter. "Newest" and "Oldest" go by booking date, the date the list shows.

## Full Bookings list on a phone: the View box ran past the card (Siddharth, 22 Dec: "Yes, fix it")
A labelled box kept the width of its longest option. Fixed in the shared table bar (`DataTable`, phone only), so every list that uses it is
covered, and on the View box itself, which the DSR, BL pending, Release BL and Export BL views draw outside that bar. The filter buttons wrap onto
a second row instead of scrolling out of sight (Line, Agent, Status and ETA were hidden). Checked at 320, 360, 390 and 430 px; a computer is unchanged.
