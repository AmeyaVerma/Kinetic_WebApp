# W4a, W4b, W5: money exits (DEV 25, branch redesign/money-exits)

## SQL (files only, 0655-0657, NOT applied; proof: supabase/migrations/0655_0657_proof.sql, ends in ROLLBACK_RESULT)
- 0655: money_visible_for(user, company); scrub_money_text(); triggers on notifications and notification_outbox cut amounts for RKS recipients who are not money-visible. Realtime sends the stored row, so the channel is cut too. Kinetic and Fedrex untouched.
- 0656: redact_money_json(), is_money_key(), view approvals_staff (payload, charge_payload, field_change and summary cut for RKS non-money readers: "Changed rates · Admin only").
- 0657: booking history uses money_visible() instead of a role name (same body as 0625).

## App
- Approvals: non-Admin reads approvals_staff; falls back to approvals if 0656 is not applied yet (money then still shows until applied).
- History lists (BookingAuditLog, RecordHistory, agent audit): money fields collapse to one line "Changed rates · Admin only" outside the Admin view (src/lib/moneyRedact.ts). Their audit_log reads are Admin-only in the database anyway.
- Exports (CSV via downloadCsv/CsvButton, DSR Excel/PDF/zip, SOA csv): money columns are left out instead of refusing the file, unless the person holds the export tick (rep.gp.export.use for margin, acc.export.use for amounts). Column names decide (exportRules.ts), so a column like "Total containers" is also left out for staff.
- Search: rks_smart_search and Ctrl-K read no money (checked). Emails: only the outbox, cut by 0655.

## Not done / open
- PDFs made by print windows (invoice PDF, booking confirmation letter) were not changed; invoices are shown only to people with the invoice ticks.
- Fedrex CFS xml export (src/lib/cfs/core.ts) unchanged.
- money_visible() is Admin only today; when the money tick lands, update money_visible_for() too.
