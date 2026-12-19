# Change 10 of 11 on the Kinetic NVOCC side (19 Dec 2026): "Docs missing" before the tax invoice

His approved words (main chat decisions log, 19 Dec 6:58 AM IST, "Go with this"):
"Docs missing" column on proforma list + proforma page; export: booking copy, SI, VGM, SB, approved HBL draft, MBL; import: MBL, HBL,
IGM no, arrival notice; plus KYC gaps and TDS letter when cut. Proforma always allowed; tax invoice button grey with "Missing: ..." until
clear. Required list per booking type editable per company in Settings.

The RKS team built it for freight jobs (SQL 1530/1531/1532, live, docs/SIDD_NOTES_DOCS_MISSING.md) and left NVOCC invoices (booking_id,
no ff_shipment_id) to this channel. This build reuses everything they made: the docs_required table and its list per company and booking
type, docs_required_choices (keys and labels), docs_required_get/set, the answer shape, the "Missing: ..." message, the client reader
(src/lib/docsMissing.ts) and the two components (DocsMissingNote, DocsMissingCell). Nothing is copied. RKS and Fedrex are unchanged.
Branch kl-docs. SQL 1750 is written, NOT applied.

## SQL 1750 (not applied)
Files: `supabase/migrations/1750_kl_docs_missing_nvocc.sql`, `1750_undo.sql`, `1750_proof.sql`.
Needs 1730 (Kinetic NVOCC KYC block, same branch, not applied yet) and 1530: the file stops at once if either is missing.
- `_kl_docs_missing(booking, party)` internal: the same jsonb as `_ff_docs_missing` ({booking_type, docs, kyc, kyc_note, tds, missing}).
  Returns null unless the booking is an NVOCC booking of a Kinetic company (`kl_tenant`). List = `_docs_required_items(tenant, direction)`.
- `kl_docs_missing(booking, party)`: the screens' reader; staff of the booking's company only (null for anyone else, signed out, anon).
- `invoice_docs_missing_many(ids)`: 1530's freight job query is kept word for word; a second part (union all) adds open sales proformas
  on a Kinetic NVOCC booking, with ff_shipment_id empty. Same columns, so the client reader did not change.
- `create_tax_invoice`: one block inserted just before the 1520 TDS block (after 1530/1532's freight job block, which is not touched).
  A Kinetic NVOCC sales proforma is refused with "Missing: a, b, KYC ..., TDS letter. The proforma stays as it is; the Tax Invoice can be
  created once these are in." Guarded: stops if the 1520 anchor is not there exactly once or the 1530 block is gone; runs once.
- Undo takes out exactly the inserted text (create_tax_invoice comes back byte for byte) and puts `invoice_docs_missing_many` back to its
  live text of 19 Dec (md5 adb54a70bfbad039c0f7212911a14e91), then drops the two readers. docs_required and its rows stay (1530's).
- No change to docs_required_choices: every paper he approved for NVOCC already has a key (BOOKING_COPY, SI, VGM, SHIPPING_BILL,
  HBL_DRAFT_APPROVED, MBL; MBL, HBL, IGM_NO, CAN). 1750 has an NVOCC rule for each of the 14 keys, so any list an Admin ticks works.

## When a paper counts as in on an NVOCC booking (readings, say if wrong)
A paper counts when the booking shows it in any place the team already keeps it. "Upload" = a booking_documents row of that type that is
not just a 'pending' placeholder; "tick" = a lifecycle step (booking_milestones lc_ key) with a date.

| Paper (Settings key) | Counts when |
|---|---|
| Booking copy (BOOKING_COPY) | "Booking received" tick, or a "Booking Copy" upload |
| SI | SI upload, or "SI received" tick |
| VGM | VGM upload, "VGM received" tick, or every box on the booking has its VGM weight |
| SB copy (SHIPPING_BILL) | Shipping bill upload, "Shipping bill and LEO" tick, or the SB number on the booking |
| Approved HBL draft | "HBL draft approved" tick, or the House BL issued or released (BL desk, "HBL issued/released" tick, or a BL upload). Reads "HBL draft approval" while a House BL draft exists |
| HBL | House BL issued or released on the BL desk, "HBL approved and issued" or "HBL released" tick, or a BL upload |
| MBL | Master BL upload, "MBL received" or "Line MBL released" tick, a Master BL issued on the BL desk, or (imports only) the MBL number on the booking |
| IGM no. | The IGM number on the booking |
| Arrival notice (CAN) | Arrival notice generated on the Documents tab, a CAN upload, or the "Arrival notice (CAN) sent" tick |
| LEO / CI and PL / DO / MBL draft / Freight certificate (not on his list; only if an Admin ticks them) | LEO date or SB/LEO tick; commercial invoice upload; a DO issued (DO desk or generated) or upload or "DO released" tick; MBL in or an "MBL Draft" upload; a "Freight Certificate" upload |

1. One list per company and booking type, shared at Kinetic by NVOCC bookings and freight jobs (Kinetic also has freight jobs, which
   already follow this list through 1530). Settings > Documents is already open at Kinetic (Admin). A separate NVOCC list would need a
   table change; say if you want one.
2. Booking copy: the NVOCC Documents checklist has no "Booking copy" upload slot today, so in practice it is the "Booking received"
   tick. The CRO does not count as the booking copy. Say if it should.
3. MBL on an import counts once the MBL number is on the booking (the origin agent's MBL); on an export it needs the line's MBL
   (upload, tick or Master BL issued), because the MBL number is often known before the MBL itself.
4. IGM no. is the number on the booking only; the "IGM filed by the surveyor" tick alone does not count.
5. KYC: the invoice's bill-to party, through 1510's party gate and 1730's running-booking rule. It holds the tax invoice only when
   Kinetic's KYC block is on, there is no 30-day override and the booking is not a running one (made before the switch, or under an
   override). Otherwise it shows as a grey note. Kinetic's switch is off on live, so KYC does not hold anything yet.
6. TDS letter: `_tds_letter_pending` for the booking (1520). For an NVOCC proforma 1750 speaks first, so the papers, KYC and the TDS
   letter come in one message (1520's own "Waiting for TDS letter" never speaks separately here), the same as 1530 does for freight jobs.
7. A booking with no Export/Import direction asks for no papers (KYC and the TDS letter still count).
8. The message keeps RKS's exact wording, so a list ending in "IGM no." reads "IGM no.. The proforma stays ..." as it does on RKS.

## Screens (Kinetic only)
- `src/lib/docsMissing.ts`: `useDocsMissing(ffId, partyId, klBookingId)` reads `kl_docs_missing` when there is no freight job and a
  Kinetic NVOCC booking is passed. Pure helpers in `src/lib/docsMissingTarget.ts` (`docsMissingTarget`, `docsTabHref`).
- Invoice editor (klNvocc path): Docs missing note on the NVOCC sales proforma ("Tax Invoice locked. Missing: ..." with Open Documents
  to the booking's Documents tab, or "All documents in"); Create Tax Invoice grey with "Missing: ..." on hover. While the check has not
  answered, change 5's red KYC line stays as it is today.
- Booking Invoicing tab (`InvoicingPanel` on an NVOCC booking): "Docs missing" column on proforma rows, shown only once the database
  answers for them.
- Finance > Invoicing (`AccountsPage`): NVOCC proformas join the existing Docs missing column at Kinetic.
- Settings > Documents: one Kinetic-only line saying the list also covers NVOCC bookings, shown only once 1750 is in.
- `uploadDocumentFile` (NVOCC uploads) calls `docsMissingChanged()`, so an open proforma reads again.
- Before 1750 is applied everything looks as today: the reader is missing, so the note, the grey button, the column and the Settings
  line do not show. The only difference is one extra read on the NVOCC Invoicing tab that returns nothing.

## Live state at build (19 Dec, read only)
Kinetic: 62 NVOCC bookings, 5 freight jobs, no invoices yet, no docs_required rows (default lists). NVOCC bookings have no uploads,
no BLs and no lifecycle ticks except "Close booking" on 26 closed bookings. So once 1750 is applied a new NVOCC proforma will start
locked until the ticks, numbers or uploads are in.

## Proof
`1750_proof.sql`: run as one script `begin; <1730 if not applied>; <1750_kl_docs_missing_nvocc.sql>; <1750_proof.sql>`. It ends by
raising its results, so everything rolls back. 31 checks: create_tax_invoice without the 1750 block is the live text byte for byte
(md5 c98de0667c2debd78c357e00b37f6c00, so the RKS path is unchanged); list reader keeps the freight job query; grants; export and import
papers leave the list as they come in; a draft House BL reads "HBL draft approval"; the company list decides; proforma always saved;
list reader row; the Missing refusal; KYC grey while running, holding when not; TDS follows 1520; clear lets it through; staff read,
cannot change the list; an RKS login reads nothing; RKS open proformas get the same rows and lists; signed out reads nothing.

Result on live: NOT RUN (the database tool now asks the owner for a confirmation). It was run on a local scratch PostgreSQL 16 with
stub tables and the live text of create_tax_invoice and invoice_docs_missing_many (md5 matched live): 31 PASS, 0 FAIL. Apply, re-apply
(no change) and undo (both functions back byte for byte) were also checked there.

## Tests
`tests/kinetic/docsmissing.test.mjs` (6 checks, in `tests/kinetic/run.mjs`): which check a proforma reads (freight job always the
freight check; NVOCC only at Kinetic), the Open Documents link, and that 1750 has a rule for every key Settings offers.
