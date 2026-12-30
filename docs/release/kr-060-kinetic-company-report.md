# kr/060: the Kinetic Company report opens again, and its figures

From the full test of 28 Dec 2026. The crash fix is a commit of its own and can go live alone.

## What changed
- Company report, Overview and Month: opens again at Kinetic. A booking that was closed before anyone entered its arrival had no arrival date, and the page stopped on it. Such a booking now counts by its ETA. RKS uses the same code and is safe as well.
- Company report, every tab: when one tab fails, the row of tabs stays, so the others are one press away.
- Company report, Month, "Where this month's containers go": closed bookings stand under Arrived, so the columns add up to the total.
- Company report, Month, "Line and vendor bills due this month": says how many of the bills are not in Zoho yet, in place of calling all of them "open in Zoho". Where Zoho is not connected it only says how many are open.
- MIS Excel, "Containers arrived": counts such a closed booking by its ETA too, so it agrees with the Month tab.
- CSV downloads: a heading with a comma ("Oldest, days late") stays one column, so each heading stands over its own figures.

## What did not change
Amounts, the stage of a booking, who may open the page, the other Excel and PDF figures, Fedrex screens. The CSV fix is shared code, so Fedrex CSV files made with it follow the same rule.

## Database changes and order
None. Website only.

## Functions to deploy
None.

## Tested
- Rule tests: `node tests/home/run.mjs` (a closed booking with no arrival, one with no dates at all, the table adding up, the bill words) and `node tests/export/run.mjs` (CSV headings). The crash test fails without the fix.
- Type check and build.
- Local copy, in the browser: Kinetic Overview as all four Admins, Month as two; RKS Month as all four, Overview as one; all nine tabs open in both companies; an accounts user is still sent to Home at Kinetic; MIS Excel at both, "Containers arrived" equals the Month tab; the Receivables CSV at both, before and after (same figures, one heading per column); one tab made to fail on purpose, the tab row stayed and the next tab opened.

## Not tested
A real Zoho connection. Phones. Fedrex CSV files. The mix of bills in and not in Zoho was seen in the rule test only.

## Undo
Website back to the release before.
