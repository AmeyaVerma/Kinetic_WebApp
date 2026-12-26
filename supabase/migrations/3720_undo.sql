-- Undo 3720: the customer portal rules stop at Kinetic. Run it before every other undo of this set. What customers sent or answered stays.
update public.kl_settings s set value = 'false'::jsonb, updated_by = '3720 undo' from public.tenants t where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key in ('portal_rules', 'portal_money_roles');
delete from public._functions_before where migration = 3720;
notify pgrst, 'reload schema';
