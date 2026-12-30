# fr/022-tds-declaration (Fedrex): TDS declaration rules

**Status: LIVE, 31 Dec 2026, approved by Siddharth ("yes, take fedrex 022 and 023 live").** Asked by Siddharth on 30 Dec 2026 for all companies; this is the Fedrex part. RKS and Kinetic are SQL 4056, on their own branch. Neither needs the other.

## What changed
1. **Not needed for the payment** or for that invoice's own tax invoice. It is due within 3 days of the tax invoice, and the Paid panel says so.
2. **Late after 3 days:** the same customer (or the same PAN) can still get proformas for other job orders, but not the tax invoice. The proforma page names the invoice that is waited for, with a link. The right declaration lets it go at once. There is no Admin button to skip the wait itself.
3. **Checked at upload:** our format, filled in, letterhead, signed and stamped (or Form 16A), and the invoice number, date, company name, PAN, TDS %, net, TDS, total and paid amounts against the invoice. A file that fails is not kept, and the reason is shown. An Admin can let one file through with a reason, which is written down.
4. **Format for the customer:** the Word file with the invoice already on it, in Payments.
5. **Card "TDS declarations pending"** with the number on Sales invoices, for everyone who sees invoices. The report of the same name now looks at the declaration; before it looked at the payment advice by mistake.

## Shared files
`src/lib/tdsLetter.ts` and `src/lib/tdsPage.ts`: the reading part can be called on its own and takes the name after "To,". Without it, everything is as before for RKS and Kinetic.

In "Preview as user" the card, the notice and the format work; the upload is refused, as every change is (`previewReads.ts`).

## Database: `3920_fedrex_tds_declaration.sql`
New column `cfs_invoices.issued_at`; new functions `cfs_tds_check`, `cfs_tds_pending`, `cfs_tds_hold`, `cfs_tds_format` and their helpers; one addition each in `cfs_issue_invoice`, `cfs_receipt_before`, `cfs_invoice_before`. It reads the functions and table of 4014 (live) and changes none. No row is changed. Proof: `supabase/proofs/3920_proof.sql`.

## Going live, in order
SQL 3920, the website straight after. In between, the old website cannot attach a declaration.

## Tested
- `tests/cfs/cfs-db.sh`: forward, back, forward, and every rule; 17 made-up papers read right or refused with the right reason.
- Click-through on a built copy with made-up data (staff, Admin, yard, phone size): the format downloaded, filled in, signed, stamped, read back and passed; wrong amount, unsigned and another invoice refused; the next tax invoice held, then issued.
- The same with the Fedrex part of 4028 (live since 30 Dec) under it.
- tsc, quick release checks, older Fedrex click-throughs.
- Not tested: live data, a real scanned declaration, a real phone.

## Undo
The website before it, then `3920_undo.sql`. Declarations and payments stay.
