# Access plan — RKS and Kinetic (Siddharth, 22 Dec 2026)

Answers given one by one. Nothing here is applied until the plan is complete and confirmed.

## 1. People and companies

| Person | Companies | Level |
|---|---|---|
| Siddharth Singh | RKS, Kinetic (Fedrex as today) | Everything (admin) |
| Seema Singh Khurana | RKS, Kinetic — not Fedrex | Everything (admin) |
| Ameya | all | Everything (admin) |
| Capt. Rohit Khurana | RKS, Kinetic | His simple data view as instructed before, plus sell, buy and incentive (rebate): read and write, in both companies |
| D.Sandesh | Fedrex only | Admin in Fedrex; cannot see RKS or Kinetic |
| Chitra Lad | RKS, Kinetic — not Fedrex | Staff: Documentation + Operations |
| Dhananjay | RKS, Kinetic — not Fedrex | Staff: Documentation + Operations + MNR |
| Sudarshan Birwedkar | RKS, Kinetic — not Fedrex | Staff: Accounts / Finance |
| Advit Prasad | — | Suspended (unchanged) |

## 2. RKS — menu pages per person

| Page | Chitra | Dhananjay | Sudarshan |
|---|---|---|---|
| Bookings list | Yes | No | No |
| Booking page | Full (docs + ops) | Slim: booking no. + few details, his lifecycle steps, MNR dates and repairs | Slim: booking no. + few details, his lifecycle steps, Invoicing tab |
| Tracker + Free days & detention | Yes | Yes | No |
| MNR | No | Yes | No |
| Inbox | Yes | No | No |

### RKS booking page — slim views
- **Way in (Sudarshan, Dhananjay):** click the booking no. from their own page (Sudarshan: Invoicing; Dhananjay: MNR / Tracker), plus top search. Opening it shows booking details too.
- **Sudarshan's slim page:** details strip = customer + shipper/consignee; line, POL→POD, vessel/ETA; containers (no. + size); HBL / MBL no. Then the Invoicing tab.
  Lifecycle ticks: line freight + local invoice received; freight + local invoice raised; draft pushed to Zoho; payment received (import 19–23, export 16–20 + Zoho step). Close shipment is not his.
- **Dhananjay's page:** every non-invoice lifecycle step (same as Chitra), incl. import container moves (discharged, port out, CFS in/out, empty drop off) and export moves (empty pickup, stuffing, gate-in, loaded/sailed); plus MNR dates and repairs.

### RKS money pages

| Page | Chitra | Dhananjay | Sudarshan |
|---|---|---|---|
| Invoicing | Yes | No | Yes |
| Invoice approvals | No | No | Yes |
| SOA | No | No | No (admins only) |
| Finance | No | No | Yes, minus sensitive |

- **Sudarshan in Finance sees (RKS and Kinetic, SQL 2802):** receivables + payables, purchases & expenses, taxes + TDS report, Zoho unmatched bills, cash & collections, unbilled jobs; plus what he already held (sales register without GP, no-dues, bank lines without balances).
- **Payables / purchase bills:** he sees them in both companies; paying, deciding a variance and editing a bill stay Admin only.
- **Hidden from him (admin only):** owner dashboard, P&L, booking profit, sales by customer/lane, cash forecast, GP per TEU, agent profit & rebate, margin alerts, leakage, FX gain/loss, customer profitability, agent scorecard.
- **Sudarshan's invoice flow:**
  - Creates, edits and deletes drafts (incl. credit/debit notes).
  - A proforma needs an admin's approval first; only after approval can he go forward with it and download the normal proforma.
  - Tax invoice only after the paid flow: Paid → with / without TDS → UTR no. → TDS declaration if applicable → payment advice, OR pick an incoming payment and link it. Then he can make the tax invoice.
  - Records receipts. Sees purchase bills but cannot pay them (Siddharth, 22 Dec).
  - Cannot override document release.

### RKS other pages

| Page | Chitra | Dhananjay | Sudarshan |
|---|---|---|---|
| Customers | Yes | No | Yes |
| Agents | View only, no rates | No | No |
| Approvals | No | No | No (admins only) |
| Master data | Yes, add + edit freely | No | Yes, add + edit freely |
| HR | Yes | No | No |
| Reports: Bookings + Shipments & containers | Yes | Yes | No |
| Reports: Receivables ageing + Overdue invoices | No | No | Yes |
| Reports: Open exceptions | Yes | No | No |
| Reports: Gross profit, Profit by agent | Admin only | Admin only | Admin only |
| Settings | Yes (own settings) | Yes | Yes |
| Enquiries, Permissions, Bin & year close, Workbook library | Admin only | Admin only | Admin only |

## 3. RKS — Home cards per person

**Needs you today: each person's warnings**
- **Chitra:** BL and document warnings; job orders not sent 11 days before ETA (Nhava Sheva shipments).
- **Dhananjay:** container warnings (dates, ERC etc.); job orders not sent 11 days before ETA (Nhava Sheva shipments).
- **Sudarshan:** freight invoices not raised for shipments arriving in the next 11 days.

| Card | Chitra | Dhananjay | Sudarshan | Capt. sir | Siddharth / Seema |
|---|---|---|---|---|---|
| Arriving / Sailing (11 days) | Yes | No | Yes | Yes | |
| Freight invoices not raised | No | No | Yes | Yes | Yes |
| Shipments to be filed on Odex | Yes | No | No | Yes | |
| Job orders to be sent | Yes | Yes | No | Yes | |
| Containers at destination | No | Yes | No | No | |
| ICD pendency | No | Yes | No | Yes | |
| Money (owe us, proformas, unbilled, collected) | No | No | Yes | Yes | |
| Not booked in Zoho yet | No | No | Yes | Yes | |
| Exchange rate | See | See | See + edit | See | Siddharth edits; nobody else edits |
| Missing on open bookings | Yes | No | No | No | |
| Invoices awaiting approval | No | No | Yes | No | |
| Bookings yet to be received | Yes | No | No | Yes | |
| Customer summary | — | — | — | Moves off Home to his own menu page | |

- **Admin Home (Siddharth, Seema, Ameya):** every card.

### Capt. sir in RKS
- **Menu (simple view):** Home, Bookings (one list + Rates button for sell/buy/incentive), MNR (ICD pendency with TEUs), Invoicing, Tracker, Reports, Finance overview. Plus a new menu page, **Customer summary** (pick a customer → TEUs, lanes, bookings with invoices pending), made for him only.
- **Rates:** sell, buy and incentive, read and write.
- **Profit:** he sees GP / margin and the profit reports.

## 4. Kinetic — menu pages per person

Kinetic runs NVOCC + Freight forwarding. **Staff mirror RKS:**
- **Chitra:** full docs/ops on NVOCC + FF bookings, plus Invoicing, Customers, Agents (view, no rates), Master data, HR.
- **Dhananjay:** slim booking page, all non-invoice steps, MNR.
- **Sudarshan:** slim booking page with Invoicing; Invoicing; Finance minus sensitive; Customers; Master data; receivables / overdue reports.

The same invoice flow and report split as RKS applies.

| Kinetic-only page | Chitra | Dhananjay | Sudarshan | Capt. sir |
|---|---|---|---|---|
| Fleet | No | Yes | No | Yes |
| Free days & M&R | No | Yes | Yes | Yes |
| Documents desk (BL, manifest, DO) | Yes | Yes | No | No |
| Agency agreements, slot cost / margin | Admin | Admin | Admin | Yes |

- **Capt. sir at Kinetic:** new simple view, like RKS. Bookings list with a Rates button (sell / buy / incentive, read + write), reports, finance overview, and profit / margin shown.

## 5. Kinetic — Home cards per person

- Same split as RKS for the shared cards: Arriving, Job orders, Money, Zoho, Exchange rate, Invoices awaiting approval, Missing, Bookings yet to be received.
- **NVOCC: needs you today**, split by job:
  - **Chitra:** BL, docs, VGM and cut-off warnings.
  - **Dhananjay:** container, fleet, D&D and M&R warnings.
  - **Sudarshan:** invoices not raised or unpaid.
- **Recently opened:** removed for everyone.
- **Exchange rate:** one rate for both companies. Whatever Sudarshan (or Siddharth) enters in either company shows in the other, with its proof and history. Only those two edit.

## 6. Applying the plan

Done and live: SQL 2800 (re-tick), 2801 (Seema out of Fedrex), 2802 (Sudarshan's payables view + Finance at Kinetic).
Also live: 2803 (FX rate: Siddharth and Sudarshan only), 2804 (Sudarshan ticks invoice steps only; invoice steps need the invoice-steps tick), 2805 (Kinetic Home cards as at RKS). Each has an undo file.
Also live: 2806 (Capt. Khurana simple view at Kinetic: Home, NVOCC bookings, Free days & M&R, Freight forwarding, Finance, Invoicing, Reports).
Also live: 2807 (Kinetic invoices: same three approvals as RKS), 2808 (NVOCC lifecycle: Sudarshan ticks invoice steps only; invoice steps need the invoice-steps tick).


1. Sandesh: take away RKS + Kinetic; admin in Fedrex only.
2. Seema, Chitra, Dhananjay, Sudarshan: no Fedrex.
3. Re-tick Chitra, Dhananjay and Sudarshan in RKS and Kinetic to match sections 2–5.
4. Build:
   - Slim booking pages (Sudarshan, Dhananjay).
   - Per-person "Needs you today" split.
   - Per-card Home ticks for Kinetic.
   - FX shared across companies, with edits limited to Siddharth + Sudarshan.
   - Capt. sir: Customer summary page, Kinetic simple view, profit visible.
   - Agents without rates; Sudarshan's invoice flow (check against today's approval flow).
5. Check each person with "Preview as user" before going live.
