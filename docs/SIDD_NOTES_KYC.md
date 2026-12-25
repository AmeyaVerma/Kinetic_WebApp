# KYC checklist by firm type (change 1 of 11, 19 Dec 2026)

Siddharth approved at 6:58 AM IST (main chat, "Go with this"):
Pvt/Public Ltd/LLP: company PAN, GST cert, incorporation cert, Udyam or "not MSME" tick, cancelled cheque.
Proprietorship: owner PAN, owner Aadhaar, GST if registered, Udyam or "not MSME".
Partnership: firm PAN, deed, GST, one partner's PAN. IEC is a must-have for shipper/consignee customers.
Full = all must-haves, Partial = half or more, None = under half. Badge + missing list on bookings, proformas, invoices.

## What was built
- SQL 1500 (applied on live 19 Dec, proof in `supabase/migrations/1500_proof.sql`, undo in `1500_undo.sql`):
  - `parties.kyc_not_msme` (+ `_by`, `_at`): the "Not MSME" tick.
  - `kyc_required(firm, roles, has_gstin)`: the list. Paper keys are saved on `party_documents.doc_kind` as `kyc:<key>`
    (pan, gst, incorporation, udyam, cheque, owner_pan, owner_aadhaar, deed, partner_pan, iec).
  - `party_kyc_row(party)`: internal, no access check. Returns status, have/need, missing labels. **Change 5 (blocking) and
    change 10 (Docs missing column) should call this one** so every screen says the same thing.
  - `party_kyc_many(ids[])`: status for any staff of the party's company (no masters right needed).
  - `party_kyc(party)`: the checklist with files, for people who can read the masters.
  - `party_kyc_set(party, firm, not_msme)`: firm type and the tick (same right as editing parties).
- Screens: KYC card on the party's Documents tab (`/master/parties/:code`, and RKS `/customers/:id` Documents and KYC),
  badge on the party header and the RKS booking header, KYC line in the invoice editor (proforma, tax invoice, notes).
  `src/lib/partyKyc.ts` is the one client reader; `kycChanged(id)` refreshes every badge after an upload.
- Tenant-scoped, so Kinetic gets the same card, badge and editor line.

## Choices made where the spec is silent
- GST "if registered" (Proprietorship) = the party has a GSTIN on file.
- Overseas parties: status "Not needed" (Indian KYC does not apply).
- No firm type: None, missing "Firm type not set". Trust, HUF, Other: None, "No KYC list for X yet" (asked him which papers).
- A paper counts unless rejected, waiting for a check (portal uploads) or past its valid-until date.
  Accepted portal papers count too: PAN card -> PAN, GST certificate -> GST, IEC certificate -> IEC, Company registration -> incorporation.
- On 19 Dec no RKS party had a firm type or a KYC paper, so every local RKS customer reads None until papers go in.

## Status at hand-over (19 Dec, 7:12 AM IST)
- Pushed to main: dfae91c (code + SQL files). SQL 1500 applied on live; proof run: all 5 functions and 3 columns present,
  lists per firm type correct, status counts RKS customers 238 None + 8 Not needed, Kinetic 230 None + 5 Not needed.
  Checked as a staff login without masters rights (gets status, not the files) and as an Admin (firm type + tick saved,
  then rolled back); another company's party returns nothing.
- Left: look at the deployed site once Vercel has built dfae91c (party Documents tab card, booking header badge, invoice editor line).
- Open question for Siddharth: Trust, HUF and Other have no approved list (they read None).

## Live look, 19 Dec (after Vercel built dfae91c), RKS, Admin login
- Booking header: the "KYC None" pill shows beside the stage chips; a click lists what is missing ("Firm type not set") and links to the checklist. Works.
- Party checklist: with no firm type the card asks to pick one; NITCO LTD (already Public Limited, Customer + Consignee) lists 6 papers, IEC included,
  each with Upload, and the Not MSME tick on the Udyam line. Works. Nothing was saved during the look.
- Invoice editor (tax invoice RKS2627057): the line "KYC None: missing Firm type not set" with the checklist link shows above the bill-to block. Works.
- Fixed after the look: "Open the KYC checklist" opened the old party master page (/master/parties/<id>), which RKS people do not otherwise see
  (the RKS party list opens /customers/<id>). Where the RKS booking rules are on, the link now opens /customers/<id>?tab=compliance
  (the "Documents and KYC" tab); the customer page reads ?tab=. The card on that tab now follows the same edit right as the rest of the party page.
- Seen, not changed: under the new card the "Documents and KYC" tab still has the older "KYC documents, expiry tracked" block, whose
  "Upload KYC document" button only adds a sample "Trade license" line (no file). It does not count for the checklist. Asked Siddharth whether to remove it.
- Status rules re-run on live in a rolled-back block: Pvt Ltd 2 of 5 None, 3 of 5 Partial, 5 of 5 Full; Consignee adds IEC; an expired paper stops
  counting; Proprietorship 3 papers without a GSTIN and 4 with; Partnership 4.
