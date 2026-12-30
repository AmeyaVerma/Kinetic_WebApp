# kr/102 TDS declaration: 3 days, checked against the invoice, pending count

RKS and Kinetic. SQL 4056 first (undo: 4056_undo.sql), then the website. Works before or after kr/099.

- A TDS declaration is never needed for the payment or for that invoice's own Tax Invoice.
- Tax Invoice made, TDS cut, no declaration for more than 3 days (India dates): the customer's Tax Invoices of other bookings are refused, by the database too. Proformas can still be made and sent. The invoice says which declarations it waits for, with a link to each. There is no Admin way round; an Admin can still let one file through with a reason.
- A file is accepted only when it is our format or Form 16A and its customer, PAN, invoice number, date and amounts agree with the invoice. One declaration counts for the invoice it names.
- "TDS declarations pending" with the number on the Invoicing page and on Invoicing in the MD view; a press opens the list with the due day of each.

Checked: run, second run refused, undo, rerun; both release orders with kr/099; `tests/documents/tds-letter-db.sh` for both companies; quick suite 114 green; staff, accounts and MD view on screen.
Rollback: website back to the previous release, then 4056_undo.sql.
