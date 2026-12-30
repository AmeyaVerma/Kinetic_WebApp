# fr/016-lists-exports (Fedrex): lists, bell, search, exports and the invoice page

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** Built on `fr/015-human-errors`: 013, 014, 015, then this. From the full test of 28 Dec 2026, F36 to F44. **No SQL, no server function.**

One shared file is touched: `src/pages/SettingsPage.tsx`, "My settings", now opens for Fedrex too, without the Notifications tab. RKS and Kinetic get the same page and tabs as before. `package.json` runs four more Fedrex tests in `npm run check` (three of them existed and were not run there).

## What was wrong, and now
- **F36** The CFS picked on top did not hold in Sales invoices, Purchase invoices, notes, ageing, margin, invoice reports and the "not in Zoho" card. It does now. A note or bill without a CFS shows under each. Numbers and the "same bill twice" check still look at all.
- **F37** The bell only went to a page. It opens a list, the same one as "Needs you today" on Home. New lines: proformas sent back, paid but no tax invoice, bills past the due date, bank lines not matched, new master entries. "Approvals waiting" became one line each for proformas, bills, notes and requests. Each line only with the rights for its page.
- **F38** My settings sent a Fedrex person back to Home. It opens: profile, appearance, sign-in security and password.
- **F39** Search also finds customers and vendors (name, legal name, GSTIN), MBL, HBL, BOE, IGM, proforma and bill numbers. An invoice opens itself, not the list. "Nothing found" is said. Signs such as ( ) , " % no longer break it.
- **F40** Finance, Profit: job order number and customer instead of "Open".
- **F41** Money in Excel is a number, so it can be added up, in reports, invoice reports, tariffs, customer ledger and advances. The ledger's Excel has one column more, "Dr / Cr". R15 has totals.
- **F42** The PDF button printed the screen and cut columns off. It prints the list: all columns, A4 lying down, the heading on each page. The DSR PDF leaves out the internal note, as the customer sheet does.
- **F43** The phone number from Settings prints on invoices, notes, receipts and papers, next to the e-mail, once one is typed there.
- **F44** The invoice page stood still for 1 to 1.3 seconds while its PDF was drawn (built site, this machine; longer on a slow one). The drawing now runs in the background: no stop over 50 ms measured. Without background support the PDF is drawn as before.

## Going live, in order
013, 014 and 015 first, each with its SQL. Then the website only.

## Tested
- Click-through of F36 to F44 on a built copy with made-up data, computer and phone width; the same steps on the live build show the old behaviour. The click-throughs of 013, 014 and 015 again on this build.
- The new searches also against the real database API program (PostgREST).
- `tests/cfs/print-list.test.mjs` (new), quick release checks, tsc.
- Not tested: on live data, on a real phone, a real printer; an actual password change (the page and its boxes open).

## Undo
The website before it. Nothing is saved differently.
