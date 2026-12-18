# HBL and MBL check, then fill the booking (18 Dec 2026)

His words: "when the MBL and HBL is uploaded, check both for the correct things. MBL CONSIGNEE AND HBL DELIVERY AGENT SHOULD BE RKS GLOBAL
LOGISTICS PRIVATE LIMITED with our details … hbl consignee notify and shipper can be checked from the booking parties … container no.s and
seal numbers and other details should be cross checked between the two, any discrepancies shall be brought to our attention, then if/once
there are no discrepancies, please pull the data and fill in the booking details like container infos and other things, cargo details etc"
and "once this is pushed, please sync all data from the mbl hbl once checked into the bookings".

## Done
- **Reader (blParse.ts):** reads the whole party box (name, address, phone, mail, GST, PAN) for shipper, consignee, notify and delivery agent;
  drops form text that was being read as values (MSC MBLs gave "AGENT:", "AND VOYAGE NO(see Clause 8 & 9)", "NEGOTIABLE" as the BL number);
  splits "VESSEL - VOY"; now also reads commodity (said to contain / description of goods), HS code and kind of packages.
- **RKS details (blOwnDetails.ts):** on import bookings at RKS, the MBL consignee and HBL delivery agent must carry RKS Global Logistics,
  Crescent Business Square 1009 Kherani Road Saki Naka Andheri East 400072, 8655944515, pricing@rks-global.com, GST 27AAOCR7670N1ZE,
  PAN AAOCR7670N. Each missing or different part is listed.
- **Checks (blSyncPlan.ts):** HBL shipper, consignee and notify against the booking's parties; HBL against MBL (vessel, voyage, ports,
  packages, weights, each container's seal, type, packages and weights); each BL against what the booking already has.
- **Documents tab, BL check card:** discrepancies at the top in red; checks that could not be made (box unreadable) in amber with a
  Fill anyway button; when nothing disagrees the booking is filled by itself.
- **Fill:** only EMPTY booking fields (HBL/MBL no and date, vessel, voyage, POL, POD, FPOD, packages, kind, gross/net weight, commodity,
  HS code, freight terms, number of containers) and Container info (containers both BLs agree on; empty seal, type, packages, weights).
  Nothing already typed is overwritten. Every fill is logged in bl_sync_log with the before and after values of each field and the
  Container info rows before and after (the proof and the undo).
- **Settings > Documents (Admin, RKS): Check and sync all** reads every booking with an HBL and MBL again, fills the clean ones and lists the
  rest with what differs. These reads send no mail or bell.
- **SQL 1370 (on live):** bl_sync_log, bl_sync_apply (fill-only-empty, per field, logged), save_bl_check_quiet, MBL consignee RKS rule on.
  Proof: 1370_proof.sql. Undo: 1370_undo.sql.
- Tests: tests/booking/bl-sync.test.mjs (new), tests/booking/bl-reader.test.mjs (still passes).

## Defaults picked
- RKS-details check runs on Import bookings at RKS only.
- A BL value that differs from the booking counts as a discrepancy and stops the fill.
- Parties are checked, not filled.

## Left / for Siddharth
- Company settings (Settings > Company) still have the Mulund address, ceo@rks-global.com and +91 86559 44514. The check uses the Saki Naka
  details he gave, not company settings.
- The backfill runs from Settings > Documents > Check and sync all in his browser (reading the stored BL files from the server side was not allowed).
- PUSHED bb232de to main, 18 Dec 2026.

## Fix 18 Dec (his run on RKSF2627000007: 17 containers shown as differing)
- Weights printed with a decimal comma (Turkish HBLs: "26100,000 KGS") were read as 26100000. One reader now takes 26100,000 /
  26100.000 / 26.100,000 / 26,100.000 all as 26100, on both BLs and in every compare.
- 20DC = 20DRY = 20DV = 20GP = 22G1, 40HC = 40HQ = 45G1 = 40 HIGH CUBE (and RF, OT, FR, TK) count as the same container type.
- Column headings read as values ("Voyage No", "Container No, Seal No"), masked boxes (XXXXXXXX), a company name in a port box, and
  the shipper's name read as the goods are dropped. On a BL with several containers, a gross weight that is only one container's is
  replaced by the sum of the containers.
- PUSHED 7c7a0ed to main, 18 Dec 2026.

## Fix 2, 18 Dec (his words: "there is no missing details in the mbl and hbl, check clearly it may not be exactly below but it is in the same rectangle" / "check the whole bl to make sure the weight isnt there")
- Party boxes are read as a rectangle: every line and every column inside the box, from its label down to the next box, not one cell
  per line under the label. MOB, MAIL and PAN printed beside the GST line or on the right of the city line are now inside the box.
- GNW (Turkish) HBLs print labels with a dotted capital I (SHİPPER, NOTİFY, DELİVERY, PORT OF LOADİNG). Labels are matched with
  İ/ı folded to I, so shipper, consignee, notify, delivery agent and ports are found on those HBLs.
- Labels after a slash ("SHIPPER/EXPORTER") are found.
- The whole BL text is kept with each read (read._text). An RKS detail (mobile, mail, GST, PAN, address part) that is not in the box as
  read but is printed anywhere on that BL counts as there. A different value printed in the box itself is still flagged as wrong.
- Weights: a weight (100 kg or more) printed anywhere on the BL, in any reading of its separators, counts as the same as the booking's or
  the other BL's. The fill then keeps the figure printed on both BLs. A weight printed nowhere on the BL is still a difference.
- Old saved reads have no whole-BL text, so "Check and sync all" needs one more press to read the BLs again.
- PUSHED 0d02607 to main, 18 Dec 2026.
- Tests: tests/booking/bl-sync.test.mjs (dotted I labels, two-column box, short box with details elsewhere, weight lower on the BL).

## Fix 3, 18 Dec (his two PDFs of RKSF2627000007: GNW HBL draft GNW2601624EXY and MSC sea waybill MEDUAT456830)
Run through the reader in node (pdf.js, same code as the browser) before and after:
- GNW HBL page 1 prints its box headings as part of the form, not as text. With no SHIPPER / CONSIGNEE / NOTIFY heading found, the
  top of page 1's left half is read as the three boxes, top to bottom. "CARRYING VESSEL'S AGENT AT THE PORT OF DESTINATION" is now a
  delivery agent heading. A port printed with no heading counts as read when its name is on that BL.
- A value printed to the right of its heading is read ("HBL No | GNW2601624EXY", "SEA WAYBILL No. | MEDUAT456830").
- A longer heading is not taken for a shorter one ("PORT OF DISCHARGE AGENT:" is not "PORT OF DISCHARGE").
- A party box stops at the next column's headings (MSC "CARRIER'S AGENTS ENDORSEMENTS:"), and the page's right edge ignores barcode text.
- Seals printed two rows under the container ("Seal Number:" then the number) are read; the box gap that ends a party box is 45.
- BL date: a date a few rows under the date heading, nearest its column (MSC issue date 12-Oct-2026).
- RKS address: a one-letter slip in a long word still finds the part (the HBL prints "CRESENT").
- "SAME AS CONSIGNEE" on the BL matches the consignee's name in the booking's notify party on the check card too.
- Result on 0007: no discrepancy. 17 containers, seals, types and weights agree on both BLs; RKS details complete on both.
- PUSHED 85ed671 to main, 18 Dec 2026.
