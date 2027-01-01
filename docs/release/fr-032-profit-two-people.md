# fr/032-profit-two-people (Fedrex): profit and loss only for two people

**Status: built, waits for approval.** Siddharth, 1 Jan 2027: "no profit and loss for anyone except me and capt khurana".

## What changed
1. The database keeps a list of who sees profit at Fedrex (`cfs_profit_viewers`, SQL 3928): Siddharth and Capt. Khurana. Being an Admin is no longer enough. Nobody can read or change the list from the app.
2. Only for them: the profit cards, Finance > Profit dashboard and Job order profit, the Margin tab of Sales invoices, the profit and the cost on a job order's money card, other billing, the tax rate, margin and "sold below cost" on an invoice and on an invoice approval, and sales beside purchases on the Finance overview.
3. Before this, staff with the Bills tick also saw the margin on an invoice. They do not any more.
4. Others keep their work: bills, invoices, what was bought, "Bought, not on the sale", receivables, payables, GST. The monthly chart shows them the number of documents.
5. A preview of another person shows no profit.

Not closed by this: a person who may open both the sales and the purchase bills can still work a profit out by hand.

## Shared files
`ProfitCards.tsx`, `StaffFinance.tsx`, `previewReads.ts`. Each asks for Fedrex first; RKS and Kinetic keep "every Admin". `profit_tax_rate_set` gets one more condition, for the Fedrex tenant only.

## Database
SQL 3928, before the website. After it, check that the list holds exactly two people.

## Tested
The Fedrex database test (forward, back, forward, rules), a click-through as a named person, another Admin and staff on a built local copy, tsc, quick release checks. Not tested: live data.

## Undo
The website before it, then `3928_undo.sql`.
