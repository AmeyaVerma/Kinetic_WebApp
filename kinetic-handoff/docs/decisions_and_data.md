# Decisions and data issues

Siddharth settled the open points on 11 Dec 2026. Each is a row in `kl_settings` (all now `pending_decision = false`), so a later change means one setting row, not the code, unless noted.

## Decisions

| # | Decision | Decided | Setting key |
|---|---|---|---|
| 1 | Agency commission basis | Set per agency agreement (basis and which bookings); no global default | `commission_basis` = per_agreement |
| 2 | Import detention | From discharge. Slabs count on the tariff's standard free days (7 standard, 5 special), so the 1st week is days 8 to 14. Extra free days given to a customer do not restart the slabs: with 14 free days, billing starts on day 15 at the 2nd week rate. Export unchanged (slabs after the box's free days) | `import_dnd_start` = discharge, `import_slabs_from` = standard_free_days |
| 3 | Who issues HBLs | Mumbai issues every HBL; an agent's change is a request that Kinetic approves as a new version | `hbl_issuer` = mumbai_only |
| 4 | Empty repositioning | Not a booking type. Each empty move is a depot move on the box | removed (`empty_repo_as_booking` dropped; `booking_type` = cargo only) |
| 5 | House IGM | The surveyor files it. The ERP builds the file; Kinetic records IGM no., date and item no. | `house_igm_filer` = surveyor |
| 6 | Quotes | Stay outside the ERP for now | `quotes_in_erp` = false |
| 7 | Credit limits | None; release is gated by payment | `credit_limits` = false |
| 8 | FX | Typed per invoice by the invoice maker (default; not answered) | `fx_mode` = per_invoice |
| 9 | HBL number | Own KLMTD series (live counter at 19), not the booking number | `hbl_equals_booking_no` = false |
| 10 | 330 boxes typed HD | Treated as 20GP (default; not answered) | mapping in 002 and 009 |

## Data found in the live Kinetic database (read only, 10 Dec)

- **Container statuses are free text.** 344 boxes: Gate In Empty 124, Loaded Full 126, Pickup by Shipper 48, Gate In Full 36, AVAILABLE 2, UNDER REPAIRE 2, blank 6. `sql/009` maps them; check its preview before the update.
- **4 boxes marked Off Hire still read Loaded Full.** Need a call on which is true.
- **4 container numbers fail the ISO check digit:** ECMU1663477, FORU2021165, SCLU7809927, XXXU1516961. The ISO trigger in 002 refuses bad numbers on insert or number change only, so these rows survive until fixed.
- **Type "HD" on 330 boxes.** Treated as 20GP everywhere (decision 10); the mockups now show 20' GP.
- **No CSC expiry on any box, no per diem on any box.** CSC check is off (`csc_missing_blocks = false`) until dates are loaded.
- **Two counters:** 31 NVOCC bookings vs 19 BLs. Both stay (decision 9); existing HBLs that carry a KLNVO number keep it as issued.
- **KLINV sequence exists twice** (fy 2627 and ALL, both at 5). Confirm which one the invoice code reads before go-live.
- **mnr_jobs is empty** for every tenant, so M&R can start clean.

## Places money could leak today (fix while building)

- `containers.per_diem` is readable by all staff (empty now). 008 adds `container_hire_costs`; move the data and drop the column.
- `ff_shipments.sell_amount` and `quoted_sell` (KLF/RKS) are readable by staff roles that can read the row.
- `mnr_jobs.data` jsonb can hold amounts and has no column-level protection.
- `approvals.payload` is shown to staff; never copy amounts into it (005 already follows this).
