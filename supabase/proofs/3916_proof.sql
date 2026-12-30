-- Read only. Every row must say true.
with f as (select oid, oid::regprocedure::text n, prosrc s from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'cfs')
select 'two approvers, both active Admins' what, (select count(*) from public.cfs_approvers) = 2 and (select count(*) from public.cfs_approvers a cross join lateral public._cfs_approvers(a.tenant_id) x where x.user_id = a.user_id) = 2 ok
union all select 'only a Fedrex company has approvers', not exists (select 1 from public.cfs_approvers a where not public.is_fedrex_tenant(a.tenant_id))
union all select 'one approver decides, nobody else', s like '%_cfs_is_approver()%' and s like '%for update%' from f where n = 'cfs_proforma_decide(uuid,boolean,text,text)'
union all select 'the old way is closed', s like '%Load the page again%' and s not like '%update%' from f where n = 'cfs_decide_proforma(uuid,boolean,text)'
union all select 'a change takes the approval away', count(*) = 1 from pg_trigger where tgname = 'cfs_proforma_changed' and tgenabled = 'O' and tgdeferrable
union all select 'the tax invoice still needs it', s like '%inv.approved_at is null%' from f where n = 'cfs_issue_invoice(uuid,text,date)'
union all select 'nobody writes to the two tables', not (has_table_privilege('authenticated', 'public.cfs_approvers', 'select, insert, update, delete') or has_table_privilege('authenticated', 'public.cfs_invoice_approvals', 'select, insert, update, delete')
  or has_table_privilege('anon', 'public.cfs_approvers', 'select, insert, update, delete') or has_table_privilege('anon', 'public.cfs_invoice_approvals', 'select, insert, update, delete'))
union all select 'both tables are locked by row rules', bool_and(relrowsecurity) from pg_class where oid in ('public.cfs_approvers'::regclass, 'public.cfs_invoice_approvals'::regclass)
union all select 'only signed-in people call the seven', count(*) = 7 and bool_and(has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')) from f
  where n ~ '^(cfs_proforma_(send|decide|take_back|approvals|states)|cfs_approvers_(info|set))\('
union all select 'nobody calls the helpers from outside', count(*) = 7 and not bool_or(has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute')) from f
  where n ~ '^(_cfs_(approvers|is_approver|approvers_words|approval_on|proforma_says|proforma_event)|cfs_proforma_changed)\(';
