# MNR: pendency report check and Repairs (19 Dec)

Ameya (19 Dec): pendency report in MNR (containers at POD, not yet at FPOD) with filters, counts, booking no. and port names from the booking; and
"a Repairs section to each MNR booking (invoice, damage cost and photos per container), plus the Repair status report and the repairs per line and per customer report".

## Pendency (SQL 1612, branch commit 1018eb0)
- Checked against the spec: port names from the booking, booking no. on every row, filters, counts as on a date, and the two date sets
  (same POD/FPOD: Port in, Port out, CFS in, CFS out, Empty return; different: Port in, Port out, "<FPOD> in", "<FPOD> out", Empty return).
- Fixes on top: when both port ids are on the booking they decide same/different (`samePlace`); the Excel gives each final place its own in/out columns
  instead of one "CFS / ICD TUMB in" column.

## Repairs (SQL 1613)
- `ff_container_repairs`: one record per container (status, who pays, damage cost + currency, repair invoice no./date/file, up to 12 repair photos,
  repaired on, note). Staff of the company read; written only by `set_ff_container_repair` (staff only, RKS only, open bookings only).
  Files in the existing private bucket `container-files` under company/booking/container.
- `rks_mnr_repairs(p_ff)`: every repair record (open and closed bookings) + damaged containers on open bookings with no record yet.
- MNR booking page (RKS): Repairs card under the dates. MNR list (RKS): "Repairs report" tab with Repair status, Per line, Per customer, filters, Excel.
- Money: the damage cost only, kept per currency. No sell rate or profit. Staff (not only Admin) can see and enter the damage cost.
- Tests: `npm run test:mnr`. SQL tested on a local Postgres copy (`1613_proof.sql` all true, undo and re-apply clean).

NOT APPLIED: SQL 1612 and 1613 are not run on live; not merged to main.
