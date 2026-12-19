-- 1920 RKS: the Tax Invoice needs only KYC and the payment items (Ameya, 19 Dec 2026).
-- His words: "tax invoice doesnt need these documents , just kyc and the payment things i said" (about MBL, HBL, IGM no., Arrival notice).
-- "The payment things" are his 1611 rules: payment in full, the payment advice, the UTR and, where TDS was cut, the TDS declaration
-- (an Admin can still allow the Tax Invoice without them, with a reason). KYC stays as the KYC block (1510/1531) holds it.
-- How: the papers checked before a Tax Invoice come from Settings > Documents ("Papers needed before a Tax Invoice", 1530). RKS had no
-- saved list, so the default papers applied (Export: booking copy, SI, VGM, SB, approved HBL draft, MBL; Import: MBL, HBL, IGM no.,
-- arrival notice). This saves an empty Export list and an empty Import list for RKS only, so no paper is asked for. No function changes:
-- create_tax_invoice and rks_tax_invoice_check then see only KYC (from _ff_docs_missing) and the 1611 payment items.
-- The list is only used for the Tax Invoice check (and the Docs missing column, which says the same). An Admin can tick papers again in
-- Settings > Documents. Kinetic and Fedrex: no rows touched. Other companies' rows and other booking types are not touched.
insert into public.docs_required (tenant_id, booking_type, items, updated_at, updated_by)
select t.id, b.booking_type, '{}'::text[], now(), 'Ameya (SQL 1920)'
  from public.tenants t
 cross join (values ('Export'), ('Import')) b(booking_type)
 where t.name ilike 'rks%'
on conflict (tenant_id, booking_type) do update set items = excluded.items, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
