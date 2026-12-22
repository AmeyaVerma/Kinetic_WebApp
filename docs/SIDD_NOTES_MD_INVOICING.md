# Invoicing for the MD, Capt. Khurana (RKS, Siddharth, 22 Dec 2026)

His words: "also his invoicing should only show approvals needed , outstanding(per customer, and total) as a drop down per customer so he can
see which invoice is pending( only pdfs)"; "he's managing director he wont really do anything else rather than look at data and invoices and
put in the buy sell and incentive."

## What it is
- Address: `/invoice-approvals`. For a person on the simple view (`useSimpleView`) it is `SimpleInvoicingPage`; everyone else (Seema, Siddharth,
  Sudarshan) gets the Invoice approvals page as before. `RksInvoiceApprovals` in `pages/rks/SimpleInvoicingPage.tsx` picks. The simple view's
  menu, the number on Invoicing, the bell and `?open=<request>` already lead to this address, so nothing in the menu changes.
- **Approvals needed**: only the requests waiting for him. Row and review screen are the approvals page's own (`ApprovalRow`, `ApprovalReview`).
- **Outstanding**: the total per currency, then one row per customer (most owed first) that opens to the unpaid invoices, oldest first.
  Which customers are open is kept on Back and reload (`useBackState`).
- An invoice opens its PDF (`InvoicePdfView`, `PdfPages`): full screen on a phone, beside the list on a laptop. No edit, payment, Zoho or
  booking link. `?pdf=<invoice>` keeps it on reload; Back closes it.

## The figure (no new SQL)
`rks_invoice_report` (SQL 1610), the same rows as Invoicing > Reports > Outstanding payments, grouped in `lib/outstandingByCustomer.ts`:
- Issued Tax Invoices and saved Proformas with a balance. RKS makes a Tax Invoice only once the proforma is paid, so nearly all unpaid money
  sits on proformas. A proforma becomes the Tax Invoice on the same row, so nothing counts twice. Deleted, cancelled and test ones are out.
- Balance = total, with its credit and debit notes, less receipts and TDS.
- The two parts are shown under the total. "Tax invoices" alone is the figure of Receipts and ageing; the party ledger and the customer
  statement do not count proformas either.
- A proforma still waiting for approval counts too, as it does in the report, so it can stand in both cards.
- Rupees and dollars are separate totals, never added. Overdue = days past the due date (invoice date plus credit days).

## Together with the approvals branch (SQL 2660)
This branch is built on `claude/invoice-approvals-22dec-4anaei` and needs its screens. One line of its page changed: `Row` is exported as `ApprovalRow`.
If this code goes live before SQL 2660, the Approvals card is left out and Outstanding works by itself.

## Checked and not checked
- Type check, lint, build, the offline tests, and the new `tests/invoice/outstandingByCustomer.run.mjs` (in `npm run check`).
- The whole app in a real Chromium with made-up data at 390, 360 and 1440 px, light and dark: open and close a customer, open a PDF, Back,
  reload on a PDF, approve, no approvals, nothing owed, read error, and the usual view for a person without the simple view.
- On the live database, read only: the open invoices add up the same by this rule and by the ageing rule for Tax Invoices.
- NOT checked: a real iPhone or Safari, his real login, real invoice PDFs, and the smoke, roles and booking read-back tests (live test logins).
