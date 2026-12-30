# kr/065: credit and debit notes

From the full test of 28 Dec 2026. Built, waiting for approval. For RKS and Kinetic.

## What changed
- A credit or debit note is always made out to the customer of its invoice, also when the booking has another customer. An issued note made out to someone else shows an amber line.
- The note offers the lines of its invoice, with what is left to credit. A line can be brought in alone, or all at once.
- An amber line when the note is more than what is left on the invoice, or more than what is left of one charge. Only the first is refused, as before.
- The question before "Create" names the note, the amount, the customer and the invoice.
- One tax invoice on the booking: it is taken without asking which one.
- Invoices list: a credit note has the status "Credit note", never Unpaid or Overdue. Its amount stands as minus in the list, the list's totals and the Excel file.
- Sales register: before tax and tax of a credit note are minus, like its total already was.
- Customer statement (screen and A4): credit notes are a minus with their own row, debit notes a plus.
- Several credit notes created at the same moment can no longer add up to more than the invoice.

## What did not change
Tax calculation, number series, who may create a note, approval, issued notes, Fedrex screens.

## Database changes and order
SQL 4031 first (`4031_note_follows_invoice.sql`), then the website. It replaces three functions: `save_invoice`, `fin_staff_ar`, `guard_note_issue`. No table and no record is changed.

## Functions to deploy
None.

## Tested
On a local masked copy: `tests/invoice/notes-db.sh`, `tests/invoice/noteLines.test.mjs`, `tests/soa/run.mjs`; three notes created at once in RKS, Kinetic freight and Kinetic NVOCC; a credit note and a debit note from open to created on screen in all three; a credit note on a USD invoice (saved and created in Kinetic freight, opened in RKS); list, Excel, register, statement and A4; phone width; type check and build. SQL applied, undone and applied again.

## Not tested
Sending a note to Zoho. Creating a USD credit note in RKS (the test copy has no LUT number, which the existing rule asks for).

## Undo
Website back to the release before, then `4031_undo.sql`.
