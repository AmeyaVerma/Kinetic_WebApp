-- Before 3830: the switch is off, so nobody at Kinetic sees or waits for anything new, and the statement of the ERP stays with Kinetic customers. LOCAL copy, run by kl-portal-db.sh.
\pset format unaligned
\pset tuples_only on
select case when count(*) = 0 then 'PASS' else 'FAIL' end || ' the switch is off until 3830' from tenants t where t.company_kind = 'kinetic' and _kl_portal_on(t.id);
select case when _portal_no_statement(t.id) = (t.company_kind = 'rks') then 'PASS' else 'FAIL' end || ' statement on the portal, ' || t.company_kind from tenants t order by 1;
