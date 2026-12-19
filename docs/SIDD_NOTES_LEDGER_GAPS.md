# Party ledger: the three gaps (change 4, 19 Dec 2026), RKS

Approved spec (his "okay fix", 18 Dec 11:46 PM): vendor bills matched to the party whoever the vendor is (line / CFS / transporter /
typed name), unallocated advances get their own row, Zoho ledger side by side with differences highlighted. Fix the live ledger, don't rebuild.

## Status when this session stopped (19 Dec ~7:15 AM IST, Siddharth asked to restart the build on a new session)

DONE (in the repo, NOT applied live):
- `supabase/migrations/1540_party_ledger_vendors_advances.sql`, `1540_proof.sql`, `1540_undo.sql`.
- Proof run on live inside one block that ends with an exception, so it was rolled back (nothing written). Result: every check ok:
  name key; a bill with only a typed vendor name lands on the party ("Name"); bill TDS is its own line; Admin records an
  advance (own line, all unapplied); applying 20,000 to a tax invoice drops the invoice balance by 20,000, the receipt is not a
  second ledger line, 30,000 stays unapplied, ledger balance unchanged; a part-applied advance cannot be voided; staff without the
  receipts tick cannot record an advance; staff cannot call the bill matcher directly; matcher runs for Kinetic (0 bills there).
  To re-run: paste 1540 into the `-- @@1540@@` line of 1540_proof.sql.
- Info from the proof: the staff login tested CAN read the ledger and party_advances rows (it has the Customer statement tick).

WHY NOT APPLIED YET: the current front end (src/lib/partyLedger.ts `erpEntries`) treats any kind it doesn't know as a credit.
1540 adds kinds "TDS deducted" and "Advance paid" (debits) and "Advance received" (credit). Apply 1540 only together with the
front-end change below, or the live ledger shows TDS on the wrong side.

What 1540 does:
1. `vendor_bill_parties(tenant)`: each vendor bill -> party, in order: agent's linked party (merged_into followed), vendor line's
   vendor_id when it is a party id, agent GSTIN matching exactly one party, then name key (typed name, vendor line name, agent
   name / legal name) matching exactly one party's legal name, display name or alias. `party_name_key` drops case, punctuation,
   M/s, Pvt, Private, Ltd, Limited, LLP, LLC, Inc, Co, Company, Corp, The. Not callable by users (only inside the ledger).
2. `party_advances` + `party_advance_uses` (RLS read: Admin or Customer statement tick; writes only through functions).
   `party_advance_add(party, 'Received'|'Paid', date, currency, amount, fx, mode, reference, note)`, `party_advance_void(id, reason)`
   (refused once part is applied), `party_advance_apply(advance, invoice_or_bill, amount)` (invoice: amount in invoice currency,
   goes through record_receipt; bill: INR, goes through record_purchase_payment). Gates: received = receipts tick
   (acc.receipts.use), paid = payables pay tick (acc.payables.pay.use). Receipts/payments made from an advance are left out of
   the ledger (money already in the advance line).
3. `party_ledger` new fields per line: id, alt_ref (Zoho invoice no / our bill no), zoho_id (accepted Zoho payment match),
   matched_by, open_amount (invoice / bill balance), unapplied_inr (advances); party gets can_receive / can_pay.
   Vendor bill TDS is a separate "TDS deducted" debit line (Zoho shows bills net of TDS).

LEFT TO DO (next session):
- Front end `src/lib/partyLedger.ts`: add kinds 'TDS deducted' (Dr), 'Advance paid' (Dr), 'Advance received' (Cr), 'Write-off' (Cr),
  'Journal' (side from data); ORDER map; ErpLedgerDoc extra fields; `compareLedgers(erp, zoho)` pairing by Zoho id, then reference
  (ref / alt_ref, same side), then same side + amount within Rs 1 + date within 10 days; net ERP "TDS deducted" into its bill
  before pairing. Unit tests in tests/ledger/ledger.test.mjs.
- `src/components/parties/PartyLedger.tsx`: third source chip "Compare" (default when linked to Zoho): ERP closing / Zoho closing /
  difference cards; rows Date, Type, Reference, ERP, Zoho, Difference; amount-differs rows orange, only-in-ERP / only-in-Zoho rows red
  with a label; "Only differences" toggle; Excel. ERP view: "Record advance" form (received / paid, date, currency, rate, amount,
  mode, reference, note) shown when can_receive / can_pay; Apply (pick an open invoice or bill of the party) and Void on advance rows;
  "Matched by name" etc. in the details column.
- Edge function `zoho-invoice` action `ledger` (live = repo, version 21): add per doc zid (invoice_id / payment_id / bill_id ...) and
  alt_ref (reference_number); write_off_amount on invoices -> 'Write-off' line when present; customer payment bank_charges and
  unused_amount as notes; journals (GET /journals with customer_id / vendor_id, detail per journal capped ~40, only lines tagged to
  this contact on receivable / payable accounts); contact totals incl. unused_credits_receivable / payable -> Zoho's own balance,
  shown against the listed documents so anything Zoho's API doesn't itemise (opening balance, some journals) shows as one gap figure.
  Not testable from here without his login: say so in the report.
- Then: rebase, npm run check, apply 1540 on live (re-check `pg_get_functiondef('public.party_ledger(uuid)')` is still the 1268
  version first: Kinetic's channel is copying this ledger on the same database), deploy zoho-invoice, push to main.
- Not in scope but noticed: agent SOA payments (agent_statement_payments) are not in the party ledger. Not built; mention only.


## Session 2 (19 Dec, Opus restart)

Built (front end, Zoho read):
- `src/lib/partyLedger.ts`: kinds TDS deducted (Dr), Advance paid (Dr), Advance received (Cr), Write-off (Cr), Bank charges (Cr),
  Journal (side from data); `isDebit`; ErpLedgerDoc extra fields (id, alt_ref, zoho_id, zid, matched_by, open_amount, unapplied_inr,
  side, note); notes show "Matched by name / GSTIN / vendor line" and "Unapplied Rs x / Fully applied".
  `compareLedgers(erp, zoho, opening, from, to)`: pairs by Zoho payment id, then reference (ERP ref or alt_ref vs Zoho number, or same
  UTR, same side), then same side + amount within Rs 1 + date within 10 days. ERP TDS netted into its bill. Zoho bank charges folded
  back into the paired receipt when the ERP holds the gross amount, else shown as their own Zoho-only line.
  `zohoOwnBalance` (receivable - unused credits - payable + unused vendor credits) and `zohoListedTotal` -> the "not itemised" gap.
  Tests: tests/ledger/ledger.test.mjs (15 checks).
- `PartyLedger.tsx`: source chips Compare / Zoho books / ERP. Compare is the default when linked to Zoho: ERP closing, Zoho closing,
  Difference, Lines that differ; rows orange = amount differs, coral = only in ERP / only in Zoho; "Only differences" toggle; Excel.
  ERP view: "Record advance" (shown when can_receive / can_pay), Apply (open invoice/debit note or approved bill of the party,
  amount suggested) and Void (only when nothing applied) on advance lines.
- `zoho-invoice` action ledger: zid + alt_ref on every line; customer payment = amount + TDS withheld, bank charges split into
  their own line, unused amount as a note; invoice write_off_amount -> Write-off line; journals (list by customer_id and vendor_id,
  newest 40 read in detail, lines tagged to the contact on receivable/payable accounts); contact unused credits (bcy first);
  `warnings` array shown on screen. Field names follow Zoho Books v3 docs; NOT tested against his Zoho (needs his login).

## Live (19 Dec, session 2)
- SQL 1540 applied on live (migration 1540_party_ledger_vendors_advances) after re-checking party_ledger was still the 1268 version
  (Kinetic had not changed it). Proof re-run after applying (rolled back): 17 ok, 0 FAIL. Read-only check: all 273 RKS parties' ledgers
  read as Admin with no error. RKS has 0 vendor bills in the ERP today, so purchase-bill matching shows nothing until bills are entered.
- zoho-invoice deployed as version 22 (deployed code diffed against the repo: identical). verify_jwt stays off (the function checks itself).
- Front end in c7f563a, live with the next Vercel production build of main.
- Not testable from here: the Zoho read (needs a signed-in Admin and the connected Zoho org). What to check on his login: Parties >
  a party linked to Zoho > Ledger opens on Compare; ERP / Zoho closings and the gap line look right; a Zoho payment with bank charges
  and a journal show; a red "Zoho journals could not be read" line means Zoho refused the journal filter.
- Not built (out of scope, noticed): agent SOA payments (agent_statement_payments) are not in the party ledger.
