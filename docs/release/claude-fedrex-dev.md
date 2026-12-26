# claude/fedrex-dev (Fedrex Terminals session)

## 27 Dec 2026: the CFS app, built like RKS where a CFS works the same way

**State: built and tested on local copies only. Nothing is live. It waits for the owner's yes and for Release & QA.**

The branch starts from `claude/merged-release` (`2d153a01`), so it goes live after, or together with, that build. SQL 3900 to 3903; nothing below 3900 is touched.

### What changed (Fedrex only)
- **CFS OUT**: what a box still needs is listed before it goes (hold, valid DO, NOC naming the box, invoice paid). A customer with credit days needs the invoice, not the payment. NOC as PDF, bulk moves in the yard pages, empty return with depot and EIR, day out can be typed.
- **Purchase invoices**: upload the vendor's bill, it is read and fills vendor, number, dates, lines, GST, TDS and job order. Approval, then the Paid panel as at RKS.
- **Sales invoices**: proforma lines come from the customer's own tariff; Paid panel (cash, TDS, part payment); the tax invoice takes the next number by itself. Long invoices: lines carried forward, more boxes than fit go on pages of their own. A proforma is not saved while a line has no rate, and a line without a rate no longer takes the rate of another line with the same name.
- **Job order**: BL (PDF or scan) or EDI/Excel list is read and fills the job order. Boxes the database refuses stay on the screen with the reason; before, they were lost without a word on a new job order. Job order PDF. Transhipment legs are off the screens (table `cfs_jo_legs` stays).
- **Tariff of a customer who is not in the master**: matched on the full name. Before, the first word was enough, so another customer's rates could be taken.
- **Masters** like RKS: branches, contacts, documents, tariff and money tabs, fill from GSTIN, load from Excel, lists (depots, terminals, sizes), Missing rates.
- **Bank**: statement upload, the likely invoice or bill beside each line, a person confirms. **Zoho**: files to import by hand; refused, not left half empty, for a person who may not export amounts.
- **Settings**: number series, gate rules, Go-live check for blank company details.
- A date and time prints with its India day (between 00:00 and 05:30 it showed the day before).

### Shared files touched (RKS and Kinetic must behave as before)
- `src/lib/pdf/templates/RksDocument.tsx`: optional `annex` (list on extra pages). RKS never sets it; without it the pages are planned and drawn as before.
- `src/lib/warmPages.ts`: only the `/cfs/` lines.

### Order
1. SQL, one file at a time, each as one transaction, **before** the website: `3900_fedrex_gate_out`, `3901_fedrex_purchase_scan_payments`, `3902_fedrex_masters_like_rks`, `3903_fedrex_invoice_numbers_like_rks`.
2. Proof: `supabase/proofs/3900_proof.sql`, every row must say true.
3. Function `cfs-send-mail` (new, keep JWT check on). Without its secrets it sends nothing.
4. Website.

### Switches and secrets (not set by this branch)
- Mail to the CFS: secrets `CFS_MAIL_SEND=on`, `CFS_MAIL_FROM`, `RESEND_API_KEY`, and `mail_sending` = on in the Fedrex settings. Until then only the test address can get a mail.
- `out_payment_check`, `out_credit_customers`, `out_backdate_days` (7): Settings, gate rules. **From the first day a box needs its invoice paid**, because no customer has credit days yet. Set `out_payment_check` to off if the yard is not ready.

### Data to put in before the first real invoice
- GSTIN and PAN of the company: in Settings, Company they are blank. They stand on the party "FEDREX TERMINALS" (PTY-00252) in Kinetic's master, taken over from the old ERP; type them in from there. Legal name and address: `company_settings` of Fedrex has them, the Fedrex settings do not.
- Account number, IFSC and Udyam number: not found in the database or the repo; the owner has them.
- DRT tariffs (none today) and storage rates (none in any tariff). First tax invoice number `FTM/26-27/0885`: the owner is asking, wait for the answer.

### Tested, on local copies only
- `npm run test:release` with a local Postgres: all 96 passed (types, lint, build, offline suites, own-database suites, `tests/cfs/cfs-db.sh`: 3900 to 3903 forward, back and forward again, and every rule).
- New `tests/cfs/readers.test.mjs`: vendor bill, BL, EDI, bank line, Excel list, line merge, Zoho files. `tests/release/fedrex.json` was written anew after the differences were read.
- Click-through in a browser: BL and EDI read to a saved job order, a refused box, proforma from the tariff, statement upload, payment after TDS, tax invoice number, vendor bill read to paid, NOC, gate-out, masters, Zoho files. All 24 pages as Admin, ops person and at phone width without an error.
- PDFs: every Fedrex paper, and a long invoice (26 lines, 60 boxes, 4 pages). Tax invoice, proforma, credit and debit note of the shared invoice layout, short and long, drawn from the code before and after: the same picture on every page.

### Not tested
- A real EDI or IGM file, a real vendor bill or a scanned one from a CFS: only samples made for the test.
- Sending a mail (no account), a Zoho import, the live database, a real login. The click tests ran on a stand-in for Supabase, not on Supabase itself.
- `tests/release/fedrex-db.sh` (needs two copies of the live database).

### Undo
Website and function first: put the previous versions back. Then `3903_undo`, `3902_undo`, `3901_undo`, `3900_undo`. Papers, branches, depots and payments already entered are kept.
