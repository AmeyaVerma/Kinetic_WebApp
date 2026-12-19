# KYC block on the Kinetic NVOCC side (change 5, 19 Dec 2026)

Approved spec (same as RKS, docs/SIDD_NOTES_KYC_BLOCK.md): blocks new booking, proforma, tax invoice, any doc (CRO, BL draft,
arrival notice, DO letter) for Partial/None; greyed button with reason; customers/bill-to only, not vendors; running bookings get
red banner, not stopped; Admin override per party with reason, 30 days, auto-expires; override list on Admin home.

SQL 1510 (RKS team, applied) built the shared core and covered freight jobs (ff_shipments), invoices and ff_doc_files. Kinetic
NVOCC bookings live in the `bookings` table and were left to this build. Everything here reuses 1510: the same per-company switch
(`company_settings.kyc_block_on`), `party_kyc_gate_row`, `kyc_block_raise`, `kyc_block_enforced`, the overrides table, the Admin
functions and the Admin home card. Nothing is copied.

## Switch: stays OFF for Kinetic
Kinetic's switch is off on live and this build does not touch it. While it is off every screen and every save behaves exactly as
today. An Admin turns it on in Settings > Company > "Block on Partial or No KYC" (the 1510 switch, per company).

## Database: SQL 1730 (not applied)
`supabase/migrations/1730_kl_kyc_block_nvocc.sql`, undo `1730_undo.sql`, proof `1730_proof.sql`.
- `bookings.kyc_override_id`: a booking made while its customer had an override keeps running after the override ends
  (same as `ff_shipments.kyc_override_id`).
- Internal readers: `kl_booking_kyc_party(booking)` (the customer as a party id; a typed name is never blocked) and
  `kl_booking_kyc_running(booking)` (made before the switch was turned on, or under an override; mirrors `ff_kyc_running`).
- Triggers, all Kinetic only (`kl_tenant()`), all doing nothing while the switch is off:
  - `ab_kl_guard_kyc_booking` on `bookings`: a new NVOCC booking, or its customer changed.
  - `ab_kl_guard_kyc_doc` on `document_versions`: every generated document (CRO, onboard, arrival notice, DO, off loading letter,
    the BL PDF on issue or re-issue).
  - `ab_kl_guard_kyc_cro` on `cro_documents`: a CRO issued (a Draft row is not).
  - `ab_kl_guard_kyc_bl` on `bls`: a new BL (House or Master draft) and a BL turned Issued.
  - `ab_kl_guard_kyc_do` on `kl_delivery_orders`: a DO issued from the DO desk.
  Each refuses with 1510's one message, e.g. "Issuing the CRO is blocked: KYC None for X. Missing: ... Upload the papers on the
  party's KYC checklist, or ask an Admin to allow 30 days." A running booking is never stopped.
- `kl_booking_kyc_gate(booking)`: the screens' reader, same answer shape as `ff_kyc_gate` (status, missing, running, banner,
  blocked, override). Any staff of the booking's company; nothing for another company's login.
- `guard_kyc_invoice` (1510) is replaced with the same text except one line: an invoice on a Kinetic booking now asks
  `kl_booking_kyc_running()`, which adds "made under an override" to "made before the switch". The freight job line is unchanged.
  The undo puts 1510's text back word for word (read from live on 19 Dec).

## Screens (Kinetic only; the RKS screens are unchanged)
- `src/lib/kycBlock.ts`: `useKlBookingGate(bookingDbId)`, the NVOCC twin of `useFfGate`. It returns nothing before 1730 is applied,
  so nothing greys until then.
- `src/components/kyc/KycBlock.tsx`: `KlKycBanner`, the same red banner as `FfKycBanner` (both draw one shared banner).
- New NVOCC booking (`NewBookingWizard`, Kinetic only): Basics names "full KYC for X (KYC None)", Next and Confirm booking grey,
  and the red line with the reason (and Admin "Allow 30 days") under the customer. Save draft still works (a draft is no booking).
- Booking header (`KlBookingHeader`): red banner like RKS's BookingHeader.
- Documents tab (`DocumentMakerTab`, Kinetic path only): red line at the top; Add BL, Add House BL, Add Master BL, Issue BL,
  Generate and download (CRO, onboard, arrival notice, DO, off loading letter) and the BL re-issue grey with the reason.
- Container info (`KlContainersCroTab`): Issue CRO and Re-issue CRO grey with the reason, red line under the buttons.
- DO desk (`DoDeskPage`): Issue DO grey with the reason, red line in the dialog.
- Send menu (`KlSendMenu`): CRO, Arrival notice and DO mails grey with the reason.
- Invoice editor: on a Kinetic NVOCC invoice the editor now asks the booking's gate, so Save draft (new proforma or changed bill-to)
  and Create Tax Invoice grey with the red line when the booking is not a running one. Before this, the editor never greyed an
  invoice on a booking (the database still refused it). RKS and Fedrex are unchanged.

## Readings (choices where the spec is silent)
1. Customer = `bookings.booking_party_id`. It is a text column; only a party id counts, a typed name is never blocked.
2. "Any doc" = what Kinetic issues from the ERP: CRO, BL (new draft, House or Master, and issuing), DO from the DO desk, and every
   generated PDF. Uploaded files (`booking_documents`) are not blocked, the same as 1510 leaves uploads alone.
3. The Master BL is blocked too (it is a new BL from the BL series). Say if only the House BL should be.
4. The Send menu only opens a mail in Outlook (nothing is issued), but it is greyed as asked, so the mail cannot go out either.
5. Running bookings: made before the switch was turned on, or made under an override; they keep every document and invoice with
   the red banner. Turning the switch off and on again restamps the start (1510's rule).
6. Changing the customer on a booking is blocked when the new customer is short (as on RKS). The screen does not grey the
   customer field; the save shows the database's message.
7. Reuse booking makes a new booking, so it is blocked for a short customer; the header shows the database's message.

## Proof
`1730_proof.sql` runs as `begin; <1730_kl_kyc_block_nvocc.sql>; <1730_proof.sql>` and ends by raising its results, so everything
(the migration, Kinetic's switch turned on, the override, the Admin's open company and the test rows) rolls back. 41 checks:
switch off changes nothing; switch on blocks a new booking, CRO, BL draft, DO, generated documents, customer change and a proforma
on a booking made after the switch; a running booking carries on with the banner; an override lets the party through for 30 days,
stamps a booking made under it, shows on the Admin list and ends by itself; a typed customer name is never blocked; RKS rows,
RKS's switch, and the RKS freight-job invoice rule are unchanged.

Result: NOT RUN YET. On 19 Dec the database tool asked for a confirmation before running it and no answer came in time, so the
proof still has to be run once (it cannot commit) before 1730 is applied.

## How to test (once 1730 is applied and Kinetic's switch is on)
1. Settings > Company: turn on "Block on Partial or No KYC" (Kinetic Admin).
2. New NVOCC booking with a KYC None customer: red line under the customer, Next grey.
3. Open an existing booking of a None customer: red banner "This booking carries on". CRO, BL, DO and documents still work.
4. Allow 30 days on the red line; it shows on Admin home with days left; End now removes it.
