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

## Fix 4, 18 Dec (his words: "if the consignee is NSPC MERMER in hbl and in another itsNSPC MERMER etc etc, its okay as long as the name is same, full nam eisnt as important for now" / "im sure the pan and gst is there just becuase its not directly under the address the system is sayin its not there, go snd read it deeply" / "Refine the system so thay it makes no mistakes")
Checked against the saved whole-BL text of every uploaded booking (bl_checks), case by case:
- Party names: shipper, consignee and notify match when the name is the same; legal words (LTD, PVT, SAN, TIC, ITH, IHR, STI, LIMITED...)
  and the rest of the full name are ignored. A one-letter slip in a long word passes (SANTA / SANATA MERMER). Different names still flag.
- RKS details: when our box does not hold our name but the BL does, the whole BL is checked. Text PDFs with our GST/PAN missing from the
  text are read once more by OCR (pages 1-2), in case the details are printed as a picture; OCR look-alike letters (0/O, 1/I, 5/S...)
  in our GST and PAN are corrected. Form-field and annotation text in PDFs is now read too.
- "Detached ArrayBuffer" on 0001 and 0010: pdf.js took ownership of the file bytes; it now gets a copy.
- Numbered box headings ("(2) CONSIGNEE OR ORDER", "(8) FOR DELIVERY OF THE GOODS APPLY TO", "(9) VESSEL") are found. New headings:
  "Consigned to order of", "Notify address", "Please delivery apply to", "Apply for delivery to", "Cargo Weight", "Final place of delivery".
- Shipper / consignee / notify are read only above the goods table, so a "SHIPPER" word in the goods text is not a box.
- Vessel and voyage: a port printed under the vessel heading is not a vessel; a voyage with no digit is the vessel; the row under the
  heading gives both when the columns are shifted (Gemline: AL SEEF / 0004). A vessel or voyage printed anywhere on the BL counts.
- Ports with PAN, GST, phone or mail text in them are not ports.
- Packages: a TOTAL line wins; "20ft GP x 2" and "13X20GP" are not package counts; the sum of the rows wins over the first row's count.
  BLOCKS and SLABS count as packages.
- Weights: under 100 kg is never a gross weight when containers are listed ("M3" is not 3 kg). Rows with a weight column give each
  container's weight without "KG" (25.320,00).
- Seals: a seal column gives the seal from the row; a seal printed alone under the row is read under a "CTR & SEAL NO." heading only.
  Types printed as "20ft GP" read as 20GP.
- What still flags on the saved reads is real and printed that way on the BL: 0009 and 0017 MBL consignee and HBL delivery boxes
  have no GST or PAN in their text; 0017 HBL delivery box has no "Andheri East"; 0012 HBL draft's delivery box is empty.
- Tests: tests/booking/bl-sync.test.mjs (VGL, Gemline, CMA CGM / Seaglory, Transnational layouts; party names; OCR fix).
- Needs one more press of Settings > Documents > "Check and sync all" to read the BLs again and fill containers.
- PUSHED 9e6eb68 to main, 18 Dec 2026.

## Fix 5, 18 Dec (his words: "it isnt reading correctly, REFINE IT" / "im sure it has it i just checked, please refine the ocr model and make it so that no mistakes are made")
Re-read every saved HBL and MBL text (0001, 0006, 0007, 0009, 0011-0017, 0028, 0030) and compared HBL against MBL field by field.
- Scans (OCR): pages are drawn about 3000 px wide with a white margin (edge letters were lost on the 0001 GNW HBL: "RADE" for TRADE,
  "ST NUMBER" for GST); up to 4 pages are read.
- Our details: when our name, GST or PAN is not found, every page (up to 6) is read again by OCR, then once more in sparse mode, for text
  and scanned PDFs alike. Our GST and PAN are found when split ("27AAOCR 7670N1ZE") or misread by up to 2 letters for GST and 1 for PAN
  (0/O/Q/D, 1/I/L, 5/S, 8/B, 7/T...). Another company's GST or PAN is never changed. PAN found inside our GST does not count as PAN.
- Party names: a first letter for a word counts ("D. NSAAT" = DAVUT INSAAT) when another long word matches; Turkish letters fold
  (İ, Ş, Ç, Ğ, Ö, Ü). On a scanned HBL a consignee or notify that reads differently asks to be checked by eye, not a discrepancy.
- Seals: "SEAL K0262111" on the next sheet under the container (0017 MBL), a seal printed alone right under the container number
  (0009 Gemline HBL T012930), a seal one or more blank lines below "Seal Number:", and MSC riders whose blanks are symbol-font spaces
  (0006 MBL).
- Weights: a line with a long number (a seal) is never taken as a column heading (0001 MBL third container TRHU3367128 now 24,720 kg).
- Box text: BL small print ("This B/L is not negotiable unless...", "Merchant means...", carrier clauses) is never a party.
- Each check now keeps the page layout (_layout in bl_checks.read) so a result can be replayed exactly.
- Cross-check on the saved reads: container numbers, seals, packages and gross weights are the same on HBL and MBL for every booking
  (0001 3, 0006 20, 0007 17, 0009 13, 0011 10, 0012 10, 0013 10, 0014 12, 0015 9, 0016 8, 0017 8, 0028 10, 0030 9).
- Real, printed that way: 0001 MBL (CMA CGM ISB2053832) consignee and notify are "Seahawk Logistics Pvt. Ltd, Cresent Business Square..."
  with no mobile, mail, GST or PAN. 0028 booking has 11 container rows, both BLs list 10. 0009 and 0017 GST/PAN: not in the text layer;
  the new OCR pass reads the pictures on the next press.
- Needs one more press of Settings > Documents > "Check and sync all".
- PUSHED e4a14a4 to main, 18 Dec 2026.

## Fix 6, 18 Dec (his words: "why is this happening, everything is in the bl, refine it")
His screenshot was from the run at 5:54 PM IST, before Fix 5 went live. 0010 was read for the first time in that run; checked line by line:
- Freight terms: a heading naming both words ("Freight and Charges (indicate whether prepaid or collect)", "PREPAID COLLECT" column
  titles) is never the answer; the box value, then "FREIGHT COLLECT" on its own line, then a bare "Collect" line win; "Freight prepaid
  shipments will be released..." (terms sentence) comes last. 0010 HBL and MBL now read Collect, as printed.
- Global Cargo System HBL heading "Application of delivery must be made to" is a delivery agent heading (also with the OCR's lost space).
- Label small print "(if "to Order" so indicate)" and "(No claim shall attach for failure to notify)" is never a party.
- "MSC AURORA 1S645R" in one cell: vessel MSC AURORA, voyage IS645R (OCR 1 for I fixed on MSC-style voyages).
- Container weights printed "27,900.000 KGY" (OCR letter after KG) or "27,800.000" with no unit are read.
- Real on 0010, printed that way: both BLs say voyage IS645R, booking has IS647E; MBL port of loading is Sines (Riachos is the place
  of receipt), booking has Riachos; MBL consignee box text has our name, address, mobile and mail but no GST or PAN.
- PUSHED 7daa891 to main, 18 Dec 2026.

## Fix 7, 19 Dec (his words: "the sync should be automatic, and discrepancies should be available on the documents page beside the document in which there is a discrepancy, if there is a discrepancy, an option to solve it by showing the system where it exists should be there so the system gets smarter at matching things")
- Automatic (src/lib/blAuto.ts): when a booking's Documents tab opens, an HBL or MBL with no read of its own, or a read by an older
  reader (READER_VERSION = 7 in blParse.ts, saved as read._v), is read again quietly (no mail or bell), once per file per session; then,
  when nothing disagrees and everything is confirmed, the booking's empty fields and Container info are filled (applyBlSync 'auto', one
  fill per pair of reads, guarded in blSync.ts). Uploads are read at once as before. The server cannot read BL files, so this runs in the
  browser of whoever opens the booking; Settings > Documents > "Check and sync all" stays for all bookings at once.
- Beside the document (RksDocumentsTab.tsx, BlRowChecks): the HBL and MBL rows show "N discrepancies" and, under the row, that BL's
  discrepancies and unconfirmed items (Issue.slot HBL / MBL / both, Issue.key = compared field, blSyncPlan.ts), or "Checked: nothing on
  this HBL disagrees". The BL check card above stays as the detailed view.
- Show where (BlShowWhere.tsx, blTeach.ts, blReader.ts teachBl/readBox/applyLayoutHints): each item that a place on the page can fix has
  "Show where". The page is drawn; the person drags a box; the PDF's text inside it (else OCR of that box) is shown to correct; "Use this"
  saves a new check with that value (save_bl_check_quiet) and keeps the place in bl_layout_hints (SQL 1498) for the BL's layout
  (read._layout_key: letters of the issuer's top lines, words with digits left out; near matches allowed for OCR). Every later HBL/MBL of
  the same layout reads those places first, on every booking (uses counted).
- SQL 1498 (bl_layout_hints + bl_layout_hint_save/used/remove, tick rb.documents.check_bl.use) applied on live 19 Dec 07:20 IST with proof
  (1498_proof.sql). has_tab() no longer exists on live; the tick is used instead.
- Not done yet (next session): test the Show where dialog on a phone (touch drag) and on a scanned BL; a list of taught places with
  Remove (bl_layout_hint_remove exists, no screen yet); container-level fields (seal/weight per container) cannot be shown yet;
  "against the booking" items where the BL is right still need the booking edited by hand.
- Tests: tests/booking/bl-sync.test.mjs (layout key, sameLayout, teachFieldOf, applyShown for our box, voyage, weight, freight terms).
- PUSHED cbbac08 to main, 19 Dec 2026.

## Fix 8, 19 Dec (same ask, the rest of it: automatic, solve beside the document, the reader gets smarter)
- **Automatic in the background (BlAutoSync.tsx in Layout, blSync.ts autoSyncStale):** about 20 s after an Admin opens RKS, once a
  session per reader version, every booking whose current HBL or MBL has no read by this reader (read._v < READER_VERSION) is read again
  (quietly) and filled when clean (source 'auto'). One booking at a time, in that browser. The result is kept on that browser and shown in
  Settings > Documents under Check and sync all ("Last automatic run ...: N filled, N held back", Show the list). Upload and the
  Documents tab still read at once as before. Admin only, so staff browsers do not run OCR in the background.
- **Use BL value (SQL 1499 bl_use_value, blSyncPlan.ts blValueFor, blSync.ts takeBlValue):** an item "HBL/MBL against the booking" where
  the BL is right gets a button "Use BL value: X" on its row. It changes that one booking field (HBL/MBL number, vessel, voyage, POL, POD,
  FPOD, freight terms; packages and weights only when Container info has none) or the seal of one container, logs it in bl_sync_log
  (source use_bl, before and after). Offered only when the other BL does not say something else. Needs the BL check tick plus the
  Shipment tick (Container tick for a seal); every booking guard still runs as the person. Proof 1499_proof.sql (rolled back, all ok),
  applied on live 19 Dec ~07:45 IST. Undo 1499_undo.sql.
- **Show where for containers (blTeach.ts applyContainers):** container items (HBL against MBL per container, a seal against the booking,
  "no container number could be read") have Show where. The person boxes the container table; each container read inside replaces that
  container's seal, type, packages and weights, new ones are added, the rest are kept. The table's place is kept for the layout
  (field 'containers' in bl_layout_hints) like any other field.
- **Places shown (Settings > Documents, BlLayoutHintsSection.tsx):** every place shown, per BL layout and field, with what was read there,
  who showed it on which booking and how often used, and Remove (bl_layout_hint_remove).
- **Phones (BlShowWhere.tsx):** zoom x1 to x4, Move (scroll with a finger) and Draw modes, page drawn at 2000 px, a cancelled touch
  drops the box. Not tried on a real phone from here (no browser could be started in this session); needs a try on his phone.
- Tests: tests/booking/bl-sync.test.mjs (container table shown, Use BL value offered / not offered).
