# claude/fedrex-dev (Fedrex Terminals session)

## 27 Dec 2026: the CFS app, built like RKS where a CFS works the same way

**State: LIVE since 27 Dec 2026 (approved by Siddharth, taken live by the Fedrex session). Main commit `7584aa59`.** Tests before: 99 of 99 with main `914475f5` in.

- SQL 3900 to 3905 ran on live from the pushed files; `3900_proof.sql`: all 15 rows true. Invoices, bills, job orders and boxes the same before and after.
- Function `cfs-send-mail` deployed (login needed; no mail secrets set, so it sends nothing).
- Website ready on Vercel. The RKS bank feed ran without error after SQL 3904.
- Checked on live as an active Fedrex admin inside a rolled back transaction: company, job orders, gate list, own-named file row. Not checked: the pages by hand with a real login, a staff login (all four are Suspended), Zoho for Fedrex (not connected).
- To go back: the previous Vercel deployment (`914475f5`), then `3905_undo.sql` down to `3900_undo.sql`.

The branch holds `main` as of 27 Dec (`914475f5`, with the big build and the portals). SQL numbers 3900 to 3999 are kept for Fedrex. SQL 3900 to 3905; nothing below 3900 is touched.

### What changed (Fedrex only)
- **CFS OUT**: what a box still needs is listed before it goes (hold, valid DO, NOC naming the box, invoice paid). Payment first for everybody (Siddharth, 27 Dec); the switch for customers with credit days is there and off. NOC as PDF, bulk moves in the yard pages, empty return with depot and EIR, day out can be typed.
- **Purchase invoices**: upload the vendor's bill, it is read and fills vendor, number, dates, lines, GST, TDS and job order. Approval, then the Paid panel as at RKS.
- **Sales invoices**: rates come from the tariff of the **customer on the job order**, never the billing party's (Sandesh, 27 Dec; it was the billing party's before). A customer without a tariff gets the lines with blank rates to type; Paid panel (cash, TDS, part payment); the tax invoice takes the next number by itself. Long invoices: lines carried forward, more boxes than fit go on pages of their own. A proforma is not saved while a line has no rate, and a line without a rate no longer takes the rate of another line with the same name.
- **Job order**: BL (PDF or scan) or EDI/Excel list is read and fills the job order. The Customs IGM file and the CSN (.json, a whole vessel) are read as in Sandesh's two real files: BL, date, item, consignee, packages, weight, boxes. A file with many BLs asks which one; BLs for a CFS whose EDI / IGM code is in Settings are on top. Boxes the database refuses stay on the screen with the reason; before, they were lost without a word on a new job order. Job order PDF. Transhipment legs are off the screens (table `cfs_jo_legs` stays).
- **Tariff of a customer who is not in the master**: matched on the full name. Before, the first word was enough, so another customer's rates could be taken.
- **Boxes at once** (Siddharth, 27 Dec): a BL or EDI puts its containers in the list without a window. On a saved job order they are saved at once too; a scan, a wrong check digit, or boxes beside others already there wait for Save, because a saved box cannot be removed. A window opens only when the file may be the wrong one (another BL number, another CFS, none of the boxes known, more than 30 boxes without a BL number) or holds many BLs and none is surely ours. BL and EDI together: blanks are filled, differences are named, the first stays. New boxes are saved in one call.
- **Documents tab**: an Upload button on every paper needed; an upload also sets the same tick as on CFS OUT (Bill of Entry, duty, DO, Out of Charge, BL), which the gate asks for, and is kept in History. Other files take a name of one's own.
- **Vessel and voyage** keeps the terminal too, both ways with its open job orders (SQL 3905). Menu "Ops" is "Operation update" (Sandesh's list).
- **Masters** like RKS: branches, contacts, documents, tariff and money tabs, fill from GSTIN, load from Excel, lists (depots, terminals, sizes), Missing rates.
- **Bank**: nothing is uploaded. The lines come from Zoho through the bank feed that runs for RKS (function `zoho-bank-feed`, not changed): after a good read for Fedrex, SQL 3904 copies them to `cfs_bank_txns`. The likely invoice or bill stands beside each line, a person confirms. An Admin connects Zoho in the Fedrex Settings, Zoho (function `zoho-invoice`, action `connect`, not changed; own vault slot `zoho_t20a3e5df_*`).
- **Zoho**: invoices and bills go across as files to import by hand; refused, not left half empty, for a person who may not export amounts.
- **Settings**: number series, gate rules, Go-live check for blank company details.
- A date and time prints with its India day (between 00:00 and 05:30 it showed the day before).

### Shared files touched (RKS and Kinetic must behave as before)
- `src/lib/pdf/templates/RksDocument.tsx`: optional `annex` (list on extra pages). RKS never sets it; without it the pages are planned and drawn as before.
- `src/lib/warmPages.ts`: only the `/cfs/` lines.
- `src/lib/uploadRules.ts` and `src/lib/errorTracking.ts`: .igm, .json, .edi, .txt, .csv, .xls, .xml, .dat, .csn may be uploaded to the storage folder `cfs-files` only. Every other folder keeps the old rule and message.
- Data, SQL 3904: the Fedrex company is added to the row `tenants` of `zoho_bank_feed_config` (RKS stays in it), and a trigger on `zoho_bank_feed_runs` returns at once for any other company. The feed skips Fedrex until its Zoho is connected.
- To know before Fedrex connects Zoho: the hourly status read and the nightly money check of `zoho-invoice` go through every connected company one after the other without catching an error per company. If the Fedrex login ever stops working, RKS's turn after it could be missed that hour. A catch per company in that shared function would close this; it is not changed here.

### Order
1. SQL, one file at a time, each as one transaction, **before** the website: `3900_fedrex_gate_out`, `3901_fedrex_purchase_scan_payments`, `3902_fedrex_masters_like_rks`, `3903_fedrex_invoice_numbers_like_rks`, `3904_fedrex_bank_from_zoho`, `3905_fedrex_terminal_on_voyage`.
2. Proof: `supabase/proofs/3900_proof.sql`, every row must say true.
3. Function `cfs-send-mail` (new, keep JWT check on). Without its secrets it sends nothing.
4. Website.

### Switches and secrets (not set by this branch)
- Mail to the CFS: secrets `CFS_MAIL_SEND=on`, `CFS_MAIL_FROM`, `RESEND_API_KEY`, and `mail_sending` = on in the Fedrex settings. Until then only the test address can get a mail.
- `out_payment_check`, `out_credit_customers`, `out_backdate_days` (7): Settings, gate rules. **From the first day a box needs its invoice paid**, for every customer. Set `out_payment_check` to off if the yard is not ready.

### Data to put in before the first real invoice
- GSTIN and PAN of the company: in Settings, Company they are blank. They stand on the party "FEDREX TERMINALS" (PTY-00252) in Kinetic's master, taken over from the old ERP; type them in from there. Legal name and address: `company_settings` of Fedrex has them, the Fedrex settings do not.
- Account number, IFSC and Udyam number: not found in the database or the repo; the owner has them.
- Customers' tariffs: 6 of 876 customers have one, and 3 of the 5 job orders are for a customer without. Those invoices need typed rates.
- The customs code of DRT (Settings, CFS partners); MSWC's is there.
- DRT tariffs (none today) and storage rates (none in any tariff). First tax invoice number `FTM/26-27/0885`: the owner is asking, wait for the answer.

### Tested, on local copies only
- `npm run test:release` with a local Postgres: all 96 passed (types, lint, build, offline suites, own-database suites, `tests/cfs/cfs-db.sh`: 3900 to 3905 forward, back and forward again, and every rule).
- New `tests/cfs/readers.test.mjs`: vendor bill, BL, EDI, bank line, Excel list, line merge, Zoho files. `tests/release/fedrex.json` was written anew after the differences were read.
- Click-through in a browser: BL and EDI read to a saved job order, Sandesh's real IGM and CSN file read and attached, a refused box, proforma from the tariff with another billing party and for a customer without a tariff, bank lines from the Zoho tables, payment after TDS, tax invoice number, vendor bill read to paid, NOC, gate-out, masters, Zoho files. All 24 pages as Admin, ops person and at phone width without an error.
- PDFs: every Fedrex paper, and a long invoice (26 lines, 60 boxes, 4 pages). Tax invoice, proforma, credit and debit note of the shared invoice layout, short and long, drawn from the code before and after: the same picture on every page.

### Not tested
- Connecting Zoho and a real bank read for Fedrex (needs its Zoho login; the lines were put in the feed's tables by hand). An EDIFACT file of a line, a real vendor bill or a scanned one from a CFS: only samples made for the test.
- Sending a mail (no account), a Zoho import, the live database, a real login. The click tests ran on a stand-in for Supabase, not on Supabase itself.
- `tests/release/fedrex-db.sh` (needs two copies of the live database).

### Undo
Website and function first: put the previous versions back. Then `3905_undo`, `3904_undo`, `3903_undo`, `3902_undo`, `3901_undo`, `3900_undo`. Papers, branches, depots and payments already entered are kept.
