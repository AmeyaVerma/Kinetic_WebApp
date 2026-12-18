-- Renumbered 1274 on 17 Dec: 1273 is also RKS tax invoice numbers (another session). This file was APPLIED LIVE on 17 Dec as "1273";
-- its saved copy in the database is still named public._functions_1273_before (the undo uses that name).
-- 1273 (KR7): document numbers carry the company's own prefix.
-- Freight documents (Cargo Arrival Notice, Freight Certificate, DO request, Job Order, HBL draft) and quotations
-- were numbered with a fixed "RKS" prefix at every company (the counters were already separate per company).
-- Now:  RKS      RKS/CAN/2026-27/0001   RKSQ2627000001   (unchanged)
--       Kinetic  KL/CAN/2026-27/0001    KLQ2627000001    (KL, as KLF / KLINV / KLPF / KLCN / KLDN / KLPI)
--       others   first word of the company name in capitals (e.g. FEDREX/...).
-- No Kinetic or Fedrex document or quotation had been numbered yet (checked 17 Dec), so nothing already issued changes.
create or replace function public._doc_prefix(p_tenant uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_rks_tenant(p_tenant) then 'RKS'
              when public.kl_tenant(p_tenant) then 'KL'
              else upper(public._co_short(p_tenant)) end
$$;
revoke all on function public._doc_prefix(uuid) from public, anon;
grant execute on function public._doc_prefix(uuid) to authenticated;

create table if not exists public._functions_1273_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('ff_doc_number_preview', 'issue_ff_document', 'new_quotation');
revoke all on public._functions_1273_before from anon, authenticated;

do $m$
declare c record; v_new text; f text;
begin
  if (select count(*) from public._functions_1273_before) <> 3 then raise exception '1273: expected 3 functions.'; end if;
  for f in select name from public._functions_1273_before loop
    select def into v_new from public._functions_1273_before where name = f;
    for c in select * from (values
        ('ff_doc_number_preview', 'return ''RKS/'' ||', 'return public._doc_prefix(public.auth_tenant_id()) || ''/'' ||'),
        ('issue_ff_document', 'v_no := ''RKS/'' ||', 'v_no := public._doc_prefix(s.tenant_id) || ''/'' ||'),
        ('new_quotation', 'v_no := ''RKSQ'' ||', 'v_no := public._doc_prefix(public.auth_tenant_id()) || ''Q'' ||')
      ) as t(fn, old_text, new_text) where t.fn = f
    loop
      if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
        raise exception '1273: % does not contain the expected text exactly once; nothing changed.', c.fn;
      end if;
      v_new := replace(v_new, c.old_text, c.new_text);
    end loop;
    execute v_new;
  end loop;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('ff_doc_number_preview', 'issue_ff_document', 'new_quotation')
              and (prosrc like '%''RKS/''%' or prosrc like '%''RKSQ''%')) then
    raise exception '1273: a fixed RKS prefix is left.';
  end if;
end $m$;
