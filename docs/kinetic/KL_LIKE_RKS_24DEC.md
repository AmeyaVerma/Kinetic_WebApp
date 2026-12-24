# Kinetic like RKS, and the monthly MIS (Siddharth, 24 Dec 2026)

Branch only. NOT on main and NO SQL applied until Siddharth says yes ("Send me previews and tell me whats up with the changes you've made before merging").

## Go-live order
1. Apply 3120, 3130, 3140, 3150, 3160, 3170 in that order (each has an undo file). 3120, 3140 and 3150 were dry-run on the live data and rolled back, for Siddharth, Sudarshan, Chitra and Dhananjay.
   3130 and 3160 were tested on a scratch Postgres only (the live tool asked for a confirmation nobody could give at night): dry-run them on live first.
   3170 (BL approval for our signature; ON HOLD, siddharth 24 Dec, with the MIS report. The DO block went live on its own as 3180): dry-run on live, rolled back, for Chitra and the Admins, and every refusal tested on a scratch Postgres.
   Two late additions, `booked` and `credits` in mis_report_data (3150) and the shipper or consignee note in invoice_check (3120), also need one live dry run.
2. Merge, tsc, vite build, tests (home, kinetic, nvlist, soa, bl, cutoff, mnr), push, check each staff login.

## What changed
- One Home at Kinetic (home/klHomeParts fills the slots of the RKS Home). MNR and freight MNR are one screen (MnrTrackingPage, `nv`); KlNvoccMnr is gone.
- NVOCC list: header in stages, View menu, 15 days, shipper. "Open" runs until the booking is closed, on Home and in the list.
- Company report and MIS (/mis) at both companies; rules in lib/companyReport.ts and lib/misReport.ts. Invoices from the old ERP ("old") are sales but never money to receive.
- Free-days clock and booking status read the dates the team enters when no Fleet move is recorded.

## Left as they were
Fleet, Documents desk, M&R repairs, D&D and SOA pages keep their layout; the NVOCC list and NVOCC reports export CSV, not the branded Excel; History on an NVOCC booking is Admin only.
