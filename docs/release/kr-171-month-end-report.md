# kr/171-month-end-report: Month-end MD report (January change 41)
## What changed
- Company report has a new tab, MD report (`/company?tab=md`, `src/pages/rks/MonthEndTab.tsx`): the months on the left with their PDF, the cover of the month on the right. The Excel and PDF in the title row give the whole report of the month shown.
- Figures in `src/lib/mdReport.ts`, with the same rules as the pages; PDF `src/lib/pdf/templates/MdReportDocument.tsx`.
- `PageExport.tsx`: a page may have a PDF of its own (`data-own-pdf`), as it already could an Excel.
## Database
SQL 4093: table `md_reports`, `md_report_list`, `md_report_read`, `md_report_make`, and the job `md-month-end` (07:07 India time on the 1st, tried again on the 2nd to 5th when it failed).
## Rules
- Made by the ERP on the 1st for the month before, kept as it was that day and never changed. Nothing is mailed.
- A month from before that (last 12 only) is made when an Admin presses Make it. Its own figures are of that month; Outstanding, funds and alerts are as on the day it is made, and the report says so.
- A dash stands where the ERP has nothing. Admins of RKS and Kinetic only, in the database as well.
## Order
After kr/170. SQL first, then the website. Released on the 2nd to 5th of a month, the job makes the last month's report the next morning.
## Tested
`tests/booking/month-end.sql`, `tests/booking/month-end.test.mjs`, release suite; browser as Admins at both companies, accounts staff, phone width and dark mode; PDF and Excel opened.
## Undo
Revert the merge, then `4093_undo.sql` (reports already made are kept in `_data_before_4093_undo_md_reports`).
