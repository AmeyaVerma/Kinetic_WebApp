# Kinetic full build: SQL files waiting (17-18 Dec 2026)

**18 Dec check: every file below is already applied on live** (their `_fix_13xx` tables, 21 Kinetic container types, the D&D tariffs and the booking ticks are all there). Nothing here is waiting.

~~None of these are applied. Each runs only on Ameya's yes, in this order, with its `_proof.sql` before and after.~~
Each has an `_undo.sql`; undo in the reverse order. Every file touches Kinetic Line rows only
(tenant 346b813c-572d-487a-ba55-e800f04753fd) or adds columns/tables that default to "no change" for RKS and Fedrex.
The app on this branch works before the files run; the features that need them show their old behaviour until then.

| Order | File | Kind | What it does |
|---|---|---|---|
| 1 | 1300_kl_iso_container_types.sql | data | Kinetic gets its own copy of RKS's ISO container type list (19 types) |
| 2 | 1301_kl_move_to_iso_container_types.sql | data | Kinetic bookings, boxes and rate lines naming an old type ("20 ft dry") move to the ISO type (20GP) |
| 3 | 1302_kl_old_container_types_inactive.sql | data | The 16 old Kinetic type names become inactive ("40 ft ER" and "40 ft ISO" stay: no ISO match) |
| 4 | 1303_kl_merge_duplicate_depots.sql | data | Same-name depot pairs become one depot each, the two seed test yards come out |
| 5 | 1340_kl_booking_party_ticks.sql | schema | Two ticks on bookings: consignee "To order", notify "Same as consignee" (default false) |
| 6 | 1341_kl_booking_party_ticks_data.sql | data | Sets those ticks on Kinetic bookings whose text already says so |
| 7 | 1350_kl_dnd_tariff_history.sql | schema | History of every change to a D&D tariff and its slab rates |
| 8 | 1351_kl_dnd_free_days_defaults.sql | data + rule | Tariff free days export 5, import 14; import slabs count from the end of the free days |

Dropped while merging: a second copy of the To order / Same as consignee columns (was 1304); 1340-1341 keep them.
