# Bookings without IEC / GSTIN; GSTIN needed before an invoice (17 Dec)

Siddharth: "remove need for IEC and GSTIN when creating a booking, make the GSTIN only needed before creating an invoice. You can send
warnings about pending IEC and GSTIN and other details in parties and show who's details are missing".

## Database (SQL 1275, already run on live 17 Dec after proof; undo in 1275_undo.sql)
- The first-booking IEC / GSTIN check is removed from `guard_ff_new_booking()` and `_booking_reuse_apply(...)` (RKS and Kinetic,
  wherever it applied). The old "add with a reason" waiver (`waive_iec_gstin`) is left in the database but nothing uses it.
- New invoice check (RKS company only, ERP-made invoices): a proforma (new, or bill-to changed) and Proforma -> Tax Invoice are refused
  when the party is Indian and has no GSTIN, unless its GST treatment is Unregistered Business or Consumer AND someone confirmed it
  (`parties.gst_none_confirmed_at / _by`). Overseas parties are never blocked. Message names the party and says what to do.
- The 187 parties that 1268 guessed as Unregistered Business are NOT treated as confirmed: someone has to add the GSTIN or press
  "Confirm no GSTIN". Picking Unregistered Business or Consumer by hand also counts as confirming.
- Proof before/after: 188 RKS parties have no GSTIN; no open proforma is blocked; no existing rows changed.

## Screens
- Parties list: "Details missing" KPI (was KYC missing); a "Missing" chip row (Any detail, GSTIN, IEC, Address, State, Email with counts);
  the KYC column is now "Missing details" with red pills (GSTIN solid red since it stops an invoice); Excel has a "Missing details" column.
- Party page: pills under the name and a warning box listing each missing detail and why.
- Finance and GST card: "Confirm no GSTIN" button for an Indian party with no GSTIN set as Unregistered Business or Consumer; shows who
  confirmed and when.
- New booking: a note under Customer saying what the party is missing; the booking still saves.
- Invoice editor (RKS): the same GSTIN message shows before Save.
- Rules in one place: `src/lib/partyMissing.ts` (IEC only for Customer/Shipper/Consignee or untagged, Indian, not Individual/Consumer;
  State only when no GSTIN).
- Old booking-wizard waiver box removed.

Next free SQL: 1276.

PUSHED 2026-12-17 to main (with SQL 1275 already live).
