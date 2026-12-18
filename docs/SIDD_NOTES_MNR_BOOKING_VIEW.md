# MNR: booking opens its own MNR page, search by HBL and MBL (18 Dec)

Siddharth (18 Dec): "in the mnr thing, instead of a drop down make it look like we go inside the booking but keep only the dates there w respective container info,
also in the mnr panel the search bar should not only search by booking and container no. but also by hbl and mbl no."

## What changed
- **SQL 1292** (`supabase/migrations/1292_mnr_bl_numbers_and_container_info.sql`, applied on live 18 Dec, proof all true): `rks_mnr_boxes()` returns ten more columns at the end:
  booking `hbl_no, mbl_no, vessel_name, voyage_no`; container `seal_no, custom_seal_no, gross_weight_kg, packages, return_depot, transporter`.
  Same gate (1264, RKS and Kinetic), same rows and order, no amount column, no data changed. Drop + create (return type changes). Proof: `1292_proof.sql`. Undo: `1292_undo.sql`.
- **Search** (`mnrMatches` in `src/lib/rksMnr.ts`): booking no., container no., HBL no. or MBL no.; spaces and case ignored. Placeholder "Booking, container, HBL or MBL no.".
  When a row is found by its HBL or MBL, that number shows under the route.
- **No more drop-down**: clicking a row opens `/mnr-tracking/:id` (`src/pages/mnr/MnrBookingPage.tsx`), styled like the booking page:
  header card (breadcrumb MNR / booking, Import or Export, where it stands, free days chip), facts (HBL, MBL, line, vessel and voyage, customer or shipper, ETD, ETA, sailed,
  then for imports arrived at FPOD, CFS, free days end and from; for exports gate-in cut-off and POL free days), then one card with every container's dates
  (same editable table as before, `MnrContainerEdit`) and each container's info under its number: seal, custom seal, packages, weight, return depot, transporter, EIR in or missing.
  "Open full booking" goes to the normal booking page. Back to MNR returns to the same tab, chip, drop-downs and search.
- A booking with no containers shows "No containers are added" with a link to add them. A closed or test booking says it is not on MNR.
- Kinetic uses the same route (its MNR tab under Free days opens it too).
- Tests: `npm run test:mnr` covers the new search.

PUSHED: main 3a9f226 (MNR booking page, HBL/MBL search), SQL 1292 applied on live 18 Dec
