# kr/168-company-report: lines, lanes, map, turnaround, free days (January changes 26 to 31 and 36)
## What changed
- Company report (`/company`) has the tabs Lines, Lanes, Map, Turnaround and Free days: `src/pages/rks/ReportTabs.tsx`, rules in `src/lib/reportFigures.ts` and `src/lib/tradeMap.ts`. `?tab=lines|lanes&at=<key>` opens one line or lane.
## Database
SQL 4091: `report_figures()`, reading only, Admins only (`_rates_admin`). Nothing is stored.
## Rules
- Bookings count in the period they were booked, cancelled ones left out. Closing and invoice turnaround count by the day closed or invoiced, imports only.
- Arrival is the actual arrival entered (or the first discharge). Without one the ETA stands in once it has passed or the booking is closed, and the page says on how many.
- Transit is ETD to arrival on arrived bookings. Delay is averaged over the bookings whose ETD or ETA was moved later.
- Sell, buy and margin per TEU in USD, weighted by TEUs, on bookings with both rates, open ones too; incentive is not in the margin. Earned profit stays on Profit.
- A lane ends at the final destination where there is one. A port without a known position is named under the map.
- Detention is shown only where the line's detention rates are entered.
## Order
After kr/167. SQL 4091 before the website.
## Tested
Run, undone and run again on a copy; `tests/booking/report.sql`; rule tests; release suite; browser as Capt. Khurana, an Admin at each company and documents staff; phone width; dark mode; Excel and PDF files opened.
## Not tested
A Kinetic NVOCC container past its free days (the copy has none).
## Undo
Revert the merge, then `4091_undo.sql`.
