# Kinetic NVOCC: suggested build order

Each step can go live on its own. Money lockdown comes first so no later screen can leak.

1. **Settings, numbering, money lockdown** (`sql/001`, `sql/008`)
   - kl_settings, kl_next_no, booking and HBL number triggers.
   - Access keys in access_catalogue; restrictive "admin only" policies on the SOA tables.
   - API layer strips money fields for non-Admin (`code/kinetic-domain.ts` → `stripMoney`).
   - Done when: an Ops login gets no money field from any endpoint.

2. **Fleet clean-up and events** (`sql/002`, `sql/009`)
   - Run the 009 preview, fix the REVIEW rows and the 4 bad numbers with Siddharth, then backfill.
   - Every status change goes through `container_events`; no screen writes `containers.status` directly any more.
   - Screens: K08 Fleet, K09 Container detail, K10 Depot moves.

3. **Bookings, CRO, pick-up** (`sql/003`)
   - KLNVO booking form (K03), list (K02), overview (K04), containers and CRO (K05).
   - kl_pickup_box for pick-ups; booking status from kl_booking_status.

4. **Free days and detention** (`sql/004`)
   - Tariffs, customer overrides, box clock, raise detention as a KLINV invoice.
   - Screen: K13 (Admin and Accounts see amounts, Ops sees days only).

5. **BL, manifest, DO** (reuse RKS BL code where it exists)
   - K06 Documents and BL release, K14 BL and manifest, K15 DO desk.
   - Release before payment needs Admin approval.

6. **Invoices and Zoho** (reuse the RKS invoice and Zoho push as is)
   - K07; KLINV, KLPF, KLCN, KLDN series.

7. **M&R** (`sql/005`)
   - K12; estimates with lines, costs hidden from staff, Admin approval.

8. **Agency agreements and agent settlement** (`sql/006`, reuse the RKS SOA engine)
   - K16 agreements, K17 monthly settlement, K18 agents.
   - Post lines from events (commission at booking, D&D share at billing, handling at gate move).

9. **Portals** (`sql/007`)
   - Customer: P01 My bookings, P02 Import booking and DO.
   - Agent: P03 Boxes at my port, P04 Monthly statement.
   - Every portal action is a request that staff accept on K21 Approvals.

10. **KLF tab** (K19): switch on the RKS freight forwarding code for the Kinetic tenant (already `ff_rks_rules=true`), KLF series only.

11. **Repositioning and leasing** (K11), once the empty-repo decision is confirmed.

12. **Go-live clean-up**: remove test bookings (6 Dec decision), reset counters to 000001 (commented block in 001), load CSC expiry dates, turn on `csc_missing_blocks`.
