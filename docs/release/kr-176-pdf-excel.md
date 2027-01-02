# kr/176 Every report as PDF and Excel (January change 21)

## What changed
- Every report and summary page already had Excel and PDF in its title row. The files now also say what they show: under the title stand the page's own line, the period, the tab or report, and the filters and search in use.
- "Open details" and "Open" on the figure cards no longer end up in the files.

## Database
None.

## Rules
- `pageNotes` in `src/lib/pageSheet.ts` reads those lines from the page. A period picker carries its period in `data-export-note` (`SpanPicker` does).
- A line with an amount or a profit in it stays off the file of someone who may not export those (`cutNotes`).

## Order
After kr/175. Website only. All three companies, as the two buttons are shared.

## Tested
`tests/home/pageSheet.test.mjs`. Both files downloaded on about 70 report pages and tabs as Admin, RKS and Kinetic. A page with no list on it says so (the weekly report before its first issue). Not looked at: dark mode, phone, staff downloads in the browser.

## Undo
Revert the merge.
