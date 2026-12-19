# No-dues certificates per financial year (change 3 of 11, 19 Dec 2026), RKS

Approved spec (main chat decisions log, 18 Dec): "Finance page per FY, every customer+vendor with an invoice/bill that FY, new list each
1 April. Status Not asked / Asked on mail (date+who) / Received (upload). 'Not asked yet' filter. Banner for Accounts+Admins from 1 April
till all asked; asked-but-not-received after 15 days back on weekly reminder list. Party page shows status per year."
Nothing sends mail. "Asked on mail" is a status Finance sets after mailing the party themselves.

## SQL 1550 (applied on live 19 Dec ~7:40 AM IST)
Files: `supabase/migrations/1550_no_dues_certificates.sql`, `1550_proof.sql` (27 checks, all ok, rolled back), `1550_undo.sql`.
- Boxes `fin.no_dues.view` / `fin.no_dues.use` (Finance page in Detailed access, Money, tickable). Admin has both.
  "Accounts" = RKS staff with `acc.receipts.use`: seeded both boxes (on live: Sudarshan Birwedkar).
- `no_dues_certificates` (tenant, fy_code '2627', party_key, status asked|received, asked_on/by, received_on/by, file, note).
  No row = Not asked. RLS read = see box; writes only via `no_dues_mark`. Audited.
- party_key: `party:<id>` (merged followed), else for vendors `agent:` / `line:` / `vendor:` / `name:<cleaned name>`.
  A typed vendor name that matches exactly one party's legal or display name (case, punctuation, M/s, Pvt, Ltd, LLP... ignored) = that party.
- Who is on a year: customers with a Tax Invoice or Debit Note (issued, not cancelled, not test) dated in the year; vendors with a
  vendor bill (not Rejected) dated in the year. Proformas do not count. Marked rows stay listed even if the invoice goes later.
- Functions: `no_dues_years()`, `no_dues_list(fy)`, `no_dues_mark(fy, keys[], 'asked'|'received'|'reset', on, path, name, note)`,
  `no_dues_banner()`, `no_dues_for_party(party)`; internal `_no_dues_parties(tenant, fy)`, `_no_dues_fys(tenant)`.
  All company-scoped (Kinetic can use the same ones).
- Received needs the file uploaded first to bucket `no-dues-files` at `<tenant>/<fy>/...`; date can't be in the future or before the FY.
- Banner: the FY that ended on 31 March (so from 1 April), while any party in it is Not asked; Admin + use box only.
- Bell: `rks_alerts` kind `no_dues_chase`, for Admin + use box: asked 15+ days ago and not Received; ref key changes weekly so it comes back
  every week. Inserted before the quote_expiring branch (after 1520's Form 16A branch).

## Screens
- Finance > No-dues certificates (`/finance/no-dues?fy=2627&show=not-asked`): FY picker, counts, filters (All, Not asked yet, Asked on mail,
  Waiting 15+ days, Received), search, pick many + "Mailed on" date + Mark asked on mail; per row Asked today / Received (upload) / Reset.
  The period and INR/USD bar is hidden on this page.
- Banner under the top bar (`NoDuesBanner`, "Later" hides it for the day on that device).
- Party pages: `PartyNoDuesCard` on `/customers/:id` Details tab and `/master/parties/:code` (under Finance and GST).
- Bell icon for `no_dues_chase`; per-type switch in the bell settings.

## Today's data
RKS FY 2026-27 list = 2 customers (Jayesh Industries, Shayna Groups: the two issued tax invoices). No vendor bills on live yet.
FY 2025-26 has no invoices or bills, so no banner shows now; it first shows on 1 April 2027 for FY 2026-27.
