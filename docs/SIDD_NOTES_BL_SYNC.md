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
