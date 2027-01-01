# fr/031-invoice-screen (Fedrex): an invoice opens on the invoice screen, as at RKS

**Status: built, waits for approval.** Siddharth, 1 Jan 2027: "user should see the invoice screen just like rks, why does it straight away show the pdf and then the option to edit it? change it".

## What changed
1. A draft proforma opens on its own screen with fields, charges and containers, ready to change, also right after the first save. "Save draft" is on once something changed.
2. The PDF is no longer drawn on the page: View and Download are buttons. They show what is saved; the page says when something is not saved yet.
3. With the approvers, approved, or with money on it, a proforma opens on the same screen to read; "Edit draft" is there where it was allowed before. Tax invoices, cancelled and deleted ones are to read.
4. Send for approval and Paid wait until a change is saved.

## Shared files
None. RKS and Kinetic are not touched. Built on `fr/030`, so 030 goes first or with it.

## Database
None.

## Tested
A click-through on a built local copy (open, change, save, send, take back, paid, tax invoice, phone width), tsc, quick release checks. Not tested: live data.

## Undo
The website before it.
