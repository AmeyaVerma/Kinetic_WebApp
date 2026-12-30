-- 4048 (Siddharth, 29 Dec 2026): "please stop asking for LUT number": a debit note to an agent (USD, no GST) and an SOA are made without one, at RKS and Kinetic freight, and the daily
-- check stops listing it. The country of the agent and the USD rate are still needed. Export tax invoices are not touched. After 4047. Undo: 4048_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4048) then raise exception '4048 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4047) then raise exception 'Run 4047 first. Nothing was changed.'; end if;
end $g$;
do $x$ declare r record; d text; begin
  for r in select * from (values
    ('public._rks_soa_missing(uuid,uuid,date)', $a$  if public._agent_papers_issuer() is null and not exists (select 1 from public.company_settings c where c.tenant_id = p_tenant and nullif(trim(c.lut_number), '') is not null) then
    m := m || 'The LUT number is blank. Fill it in Company settings.'::text; end if;
$a$, ''),
    ('public._rks_chk_admin(uuid,date)', $a$  select 'lut_blank', c.tenant_id, '', 'Company settings', 'A rebate debit note cannot be raised without it', null, '/settings?tab=company', '' from public.company_settings c where c.tenant_id = p_tenant and nullif(btrim(c.lut_number), '') is null
  union all
$a$, ''),
    ('public.rks_soa_raise_rebate_invoice(uuid)', $a$(select trim(c.lut_number) from public.company_settings c where c.tenant_id = v_t)$a$, $b$coalesce((select trim(c.lut_number) from public.company_settings c where c.tenant_id = v_t), '')$b$)) v(s, a, b)
  loop
    d := pg_get_functiondef(r.s::regprocedure);
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4048: % has changed. Nothing was changed.', r.s; end if;
    insert into public._functions_before (migration, signature, body) values (4048, r.s, d);
    execute replace(d, r.a, r.b);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4048, '(done)', 'select 1');
notify pgrst, 'reload schema';
