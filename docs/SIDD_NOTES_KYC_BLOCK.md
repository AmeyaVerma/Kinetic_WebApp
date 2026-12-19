# KYC block on Partial or No KYC (change 5 of 11, 19 Dec 2026)

Approved 18 Dec 11:46 PM IST ("okay"): blocks new booking, proforma, tax invoice, any doc (CRO, BL draft, arrival notice,
DO letter) for Partial/None; greyed button with reason; customers/bill-to only, not vendors; running bookings get red banner,
not stopped; Admin override per party with reason, 30 days, auto-expires; override list on Admin home.

## Switch: OFF on live
Siddharth was asked (main channel, 19 Dec) whether the block should sit behind an Admin on/off switch until parties have
papers (238 RKS local customers read None on 19 Dec). Until he answers, the switch exists and is **off for every company**.
- One place: `company_settings.kyc_block_on` per company. Admin turns it in **Settings > Company > "Block on Partial or No KYC"**
  (or `select kyc_block_set(true)` as an Admin). Turning it on stamps `kyc_block_since`.
- If he says "no switch, always on": run, per company, `update company_settings set kyc_block_on = true, kyc_block_since = now()
  where tenant_id = '<id>'` and remove `<KycBlockSwitch />` from SettingsPage. Nothing else changes.

## What was built
- SQL 1510 (applied on live 19 Dec ~7:27 AM IST; proof `1510_proof.sql` is a block that rolls itself back and prints
  PASS/FAIL: 22 of 22 PASS before applying; undo `1510_undo.sql`).
  - `kyc_overrides` table (RLS on, no grants: only through the functions). One live override per party, 30 days, ends by itself.
  - Triggers (database is the real block; screens only grey early):
    - `ab_guard_kyc_booking` on `ff_shipments`: new booking, or the customer (`booking_party_id`) changed.
    - `ab_guard_kyc_invoice` on `invoices`: sales side only (`type = 'AR'`, made in ERP): new proforma, bill-to changed,
      proforma to tax invoice. Credit and debit notes and purchase bills are never blocked.
    - `ab_guard_kyc_doc` on `ff_doc_files`: documents issued from the ERP (`kind = 'issued'`: arrival notice, freight
      certificate, DO request, job order, HBL draft). Uploads from outside (line MBL, SI) are not blocked.
  - Readers: `kyc_block_settings()`, `party_kyc_gate(ids)`, `ff_kyc_gate(ff)`; Admin: `kyc_block_set(on)`,
    `kyc_override_grant(party, reason)`, `kyc_override_end(id)`, `kyc_overrides_list()`.
  - Status comes from `party_kyc_row()` (SQL 1500), so the badge, the block and the Docs missing column (change 10) agree.
- Screens (`src/lib/kycBlock.ts`, `src/components/kyc/KycBlock.tsx`):
  - New booking: Next is grey on Basics with "Still needed: full KYC for X", red line under the customer with the reason.
  - Invoice editor: Save draft (new proforma or changed bill-to) and Create Tax Invoice grey, red line with the reason.
  - Documents: Issue (in the issue dialog), Generate, and Send arrival notice grey with the reason.
  - Booking header: red banner (running booking carries on; or documents and invoices blocked).
  - Admin home: "KYC overrides" card (live ones, days left, End now; ended in the last 30 days). Hidden while off and empty.
  - Party KYC card: blocked or allowed-until line, and Admin "Allow 30 days" with a reason. Also on every red line.

## Choices made where the spec is silent
- Customer = booking party. Bill-to = the invoice's party. Vendors never.
- "Running bookings ... not stopped" = bookings made before the switch was turned on, or made while the party had an override
  (`ff_shipments.kyc_override_id`). They keep documents and invoices, with the red banner. Bookings made after: blocked.
- Turning the switch off and on again restamps the start, so bookings made while it was off count as running.
- Kinetic NVOCC bookings (`bookings` table) are left to the kinetic-erp build; an invoice on a Kinetic booking made before the
  switch is treated as running. Kinetic's switch is off too.

## How to test (once the switch is on)
1. Settings > Company: turn on "Block on Partial or No KYC" (Admin).
2. New booking with a customer whose KYC is None: red line under the customer, Next grey.
3. Open an existing booking of a None customer: red banner "This booking carries on". Issue and invoices still work.
4. Party KYC card (Admin): Allow 30 days with a reason, then it shows on Admin home with days left; End now removes it.
