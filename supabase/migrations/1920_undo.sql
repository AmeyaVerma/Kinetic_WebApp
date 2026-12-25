-- Undo 1920: RKS goes back to the default papers list (no saved row = default). Only the two RKS rows that 1920 saved are removed.
delete from public.docs_required d
 using public.tenants t
 where d.tenant_id = t.id and t.name ilike 'rks%' and d.booking_type in ('Export', 'Import') and d.updated_by = 'Ameya (SQL 1920)';
