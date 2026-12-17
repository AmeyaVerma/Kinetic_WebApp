# Parties: ledger, GST treatment, customer type (17 Dec 2026)

Siddharth's ask: "need a ledger inside Parties - Customers and Vendors for finance, it should include, GST treatment (options as attached) as well anything else if you wanna add you can add it. Add customer type too (Business or individual)".

## What is built

1. **Finance and GST card** on the party (Parties > party > Details tab, and Master > Parties > party > Overview):
   - Customer type: Business or Individual (default Business).
   - GST treatment: Zoho's 10 options in a searchable dropdown, same wording and descriptions as Zoho. A suggestion button picks one from country, GSTIN and customer type.
   - Place of supply: shown, worked out from the GSTIN state code (or the state; "Outside India" for Overseas). Not stored, same rule invoices use.
   - TDS section (194C, 194J, 194H, 194I, 194Q, 195, none): shown for vendors and agents, or when already set.
   - Opening balance with Dr/Cr and as-on date (finance only).
   - Warnings: registered treatment without a GSTIN, GSTIN with Unregistered/Consumer, Overseas with an Indian country, and ERP treatment different from the linked Zoho contact's.
2. **Ledger tab** (both party pages): one ledger for the party as customer and as vendor, in INR.
   - Source: **Zoho books** (default when the party is linked to a Zoho contact, read live, read time shown) or **ERP**.
   - ERP = sales invoices, debit notes, credit notes, receipts (TDS counted as received), purchase bills and vendor credits, payments made. Purchase bills come from the agent(s) linked to the party in the Agents master (agents.party_id); the page says so when none is linked.
   - Date range (default 1 April of the current financial year to today), opening balance line, running balance Dr/Cr, totals, closing balance with a plain sentence ("X owes us ...").
   - Excel and PDF download (letterhead PDF, same kit as the customer statement).
   - Balances only: no margin, profit or buy/sell anywhere.
3. Who sees it: Admin, or staff with the existing **Customer statement** tick (cust.statement.view). The database function refuses anyone else. Opening balance: only the same people can set or change it (trigger). The Zoho read also needs the "Use Zoho" tick.

## Zoho GST treatment codes

| Label | Zoho code |
| --- | --- |
| Registered Business - Regular | business_gst |
| Registered Business - Composition | business_registered_composition |
| Unregistered Business | business_none |
| Consumer | consumer |
| Overseas | overseas |
| Special Economic Zone | business_sez |
| Deemed Export | deemed_export |
| Tax Deductor | tax_deductor |
| SEZ Developer | sez_developer |
| Input Service Distributor | input_service_distributor |

The first five are Zoho's documented codes. The last five follow Zoho's pattern and need one live check (open a Zoho contact with each, compare). Nothing is written to Zoho: the ERP only reads the contact's treatment and warns when it differs.

## For Ameya

1. Run `supabase/migrations/1268_parties_gst_treatment_ledger.sql`.
   - Adds to parties: customer_type, gst_treatment, tds_section, opening_balance, opening_balance_date.
   - Backfills blank GST treatments only (foreign country = Overseas, GSTIN = Registered regular, else Unregistered). Nothing else changes.
   - Adds party_ledger(party) and the opening-balance guard trigger.
   - Proof: `1268_proof.sql` (rolls back at the end). Undo: `1268_undo.sql`.
2. Redeploy the edge function `zoho-invoice` (new read-only action `ledger`). Until then the Ledger tab falls back to ERP with a message.
3. Front end: merge branch below; `npm run check` includes the new `tests/ledger/run.mjs`.

## Defaults picked (not asked)

- Ledger permission = existing Customer statement tick, not a new tick.
- Zoho books is the default source where linked (books are kept there); ERP otherwise.
- Ledger in INR only (RKS books are INR); original currency shown in the details column.
- Credit days and default currency not added (payment terms are on hold and the party already has currency fields).
- Customer type pill that listed roles on the RKS Details tab is renamed "Roles"; "Customer type" now means Business/Individual.

PUSHED: 17 Dec 2026, branch claude/project-thread-056tta, commit cd049d4 (rebased on origin/main 0da820b). SQL 1268 not run.
