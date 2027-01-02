# kr/169-targets: Targets and Concentration under Profit (January changes 37 and 38)
## What changed
- Profit has two more pages, `/profit?view=targets` and `/profit?view=concentration`: `src/pages/rks/TargetsView.tsx`, rules in `src/lib/targets.ts`.
- A Kinetic NVOCC booking stands under the line "Kinetic NVOCC" in every table by line on Profit (it was "Line not set").
## Database
SQL 4092: `targets_save(period, rows)`, Admins only, and one more key (`target_invoices`) in `admin_figures`. Credit limits and the margin floor keep their keys.
## Rules
- A target is typed for a month or a financial year. A month without its own takes a twelfth of the year's; a quarter adds its three months. The page says when a twelfth is used.
- TEUs count by the day booked, freight profit by the day closed, invoices raised without credit notes.
- Concentration: the largest five and Others; what has no customer, line or agent is counted apart. The sentence on top appears when one name carries more than half.
## Order
After kr/168. SQL 4092 before the website.
## Tested
Run, undone and run again on a copy; `tests/booking/targets.sql`, `tests/booking/targets.test.mjs`; release suite; browser as Admins at both companies and documents staff; phone width; PDF.
## Not tested
Dark mode.
## Undo
Revert the merge, then `4092_undo.sql` (the targets typed are kept in `_data_before_4092_undo_targets`).
