# Kinetic owners' test, 18 Dec 2026

Siddharth's ask: Kinetic ERP as ready as RKS for the owners' test. Chitra ma'am, Sudarshan and Dhananjay on Kinetic and RKS only; D.Sandesh (Admin) on Fedrex only; Admins on all.

## Done
- **Access (SQL 1284, on live):** Chitra (doc@), Sudarshan (accounts@) and Dhananjay (mnr@) get the same Kinetic screens they have on RKS, plus the NVOCC twins of each RKS screen and their team's Kinetic extras (Docs: fleet, BL/manifest, DO desk, portal requests; Accounts: invoicing and amounts; MNR: MNR, fleet, D&D). No money tick for any of them. Chitra had none before (blank Kinetic); Sudarshan and Dhananjay could not open NVOCC, freight or fleet. Now 163 / 163 / 164 ticks, 0 money. Undo: `1284_undo.sql`.
- **Staff money check (impersonated on live):** as Chitra on Kinetic, sell on freight bookings is refused, per diem, hire costs, leases, booking charges, rate lines, agent rates, D&D slabs and billing, invoices, settlements and quotes all return nothing. Sudarshan sees invoices and D&D slabs (Accounts' amounts tick), never booking charges or profit.
- **BL check (SQL 1285, on live):** the HBL/MBL check required "RKS Global Logistics" as delivery/origin agent at Kinetic too, so every Kinetic Import/Export BL check would flag and mail "agent is not RKS". Now it wants the booking's own company. The red flag on the Documents tab says the same. Undo: `1285_undo.sql`.
- **Fleet:** the 4 boxes marked Off Hire whose old status still reads Loaded Full now count as Out of fleet, not On water.
- **RKS wording on Kinetic screens:** booking wizard agent hint, carrier note on the freight detail, agent rates FX note, import page placeholder now say "the company" instead of RKS.
- **docs/kinetic/SQL_ORDER_17DEC.md:** was stale; every file in it is already on live.
- Vercel: no runtime errors in the last 24 h.

## Left / for Siddharth
- 10 TEST accounts on Kinetic (`test-*@kinetic-test.example`: admin, admin 2, finance, ops, management, kinetic_only, documentation, hr, mnr, sales). Removable before the test; not removed.
- 4 container numbers fail the ISO check digit: ECMU1663477, FORU2021165, SCLU7809927, XXXU1516961. Need the right numbers from the box records.
- Fleet states still come from the old typed status (no box moves recorded yet); the 1003 backfill to make them real states is still a decision.
- RKS booking create failed 14 times on 17 Dec 13:35-13:45 (status check on new RKS bookings). Not Kinetic; worth a look.
- PUSHED c5e4397 to main, 18 Dec 2026.
