# RKS Reports, operations only (changes 28 + 185)

Branch work for the Reports track. RKS Reports now shows bookings, containers and TEU only. There is no money on the page.

## What changed
- `/reports` for RKS opens the new page (`src/components/reports/ops/`). Kinetic and Fedrex keep their Reports page as it was.
- Tabs: Owner view (volume side of the owner dashboard), Volume, Lanes (with top lanes), Customers (with top-customer cards), Agents (volumes only), Month on month (by customer), Arrivals & sailings (DSR style), Handling & lifecycle, Report builder, Open exceptions, Team (Admin), Group view (Admin).
- Removed from RKS Reports: Gross profit tab, More reports > Gross profit, customer profit, agent profit/rebate, buy/sell/profit columns, agent SOA summary, overdue invoices, Zoho collections and receivables ageing. The old RKS file `src/components/finance/ReportsV2.tsx` is deleted. These belong to the coming Finance section.
- Report builder: filter on customer, consignee, shipper, agent, POL, POD, FPOD, country (POL / POD), lane, line, Import/Export, freight terms (prepaid or collect; the column is named "Freight terms" because the export rules treat the word "paid" as money), status, handling status, lifecycle stage, month, mode, CFS, vessel, plus a date range on booking date, ETD or ETA and a free-text search. Group by up to two fields or list bookings one by one. Measures: bookings, containers, TEU. Sort on any column. Excel, PDF and CSV. Save a setup to run again. Quick starts: Nitco Turkey imports by consignee, all bookings of one customer, one customer on a POL + POD.
- Colours: chart tokens `--viz-1` to `--viz-8` added to `src/styles/tokens.css` (light and dark each have their own steps). Import is always blue, Export always orange.

## Import TEU = 0 bug
Cause: the old Volume tab only counted a size at the very start of the container line ("40HC" counted, "HC40", "1x40" and ISO codes like "22G1" / "45G1" did not), only counted container lines (imports often have none yet, or lines without a size), and read only the first 1000 container lines (the database caps a read at 1000 rows).
Fix (`src/components/reports/ops/teu.ts`, test `tests/reports/teu.test.mjs`): the size is read wherever it sits, ISO codes count, every page of container lines is read, and containers without a sized line take the booking's own size/type. Containers with no size anywhere are counted as containers and shown as "no size given", never guessed.

## SQL (files only, NOT run)
- `0790_ops_report_setups.sql`: table for saved report setups. Until applied, setups stay in the browser and the screen says so.
- `0791_ops_group_volumes.sql`: function for the group view (RKS + Kinetic + Fedrex counts), answers only for companies where the caller is Admin. Until applied, the Group view says it needs this file.
- `0792_ops_reports_proof.sql`: read-only checks to run after the two above.

## Open questions for Ameya
1. DONE (DEV 27): the RKS Home "Overdue receivables" tile (Admin-only, OpsHome) now opens Invoicing (/accounts), which has the Overdue count card; move it to the Finance section once it exists. Kinetic Home tiles (RksHome, HomePage) still open /reports?tab=overdue, which Kinetic Reports still has.
2. Cancelled bookings are counted in volumes (as before). Say if they should be left out.
3. Shipments & containers report (`ShipmentsByReport`) was not carried over because it holds an Admin "Profit by agent" card; its volume tables are covered by Customers, Agents and the builder.
4. Plan file `MANUAL_TEST_12DEC_PLAN.md` is not on main, so this follows the list in the brief.
