-- 1265 (KR3, 16 Dec): Kinetic freight invoicing follows the RKS rules (KR0 S14, S15, S16 rule, S17).
--   request_invoice_change   : cancel / credit-note ref / amount change on a freight invoice needs no approval (1161).
--   request_invoice_discount : a discount needs a reason only, no approval (1161).
--   submit_purchase_invoice  : an INR purchase invoice needs no approval; USD asks for the rate (1161). Its number series is NOT touched
--                              (RKS rks_pi / PI..., Kinetic kl_pi / KLPI..., from 1262).
--   submit_quotation         : a loss-making quotation is Admin only (0837).
-- Invoices use public.ff_rks_invoice(tenant, booking): true for every RKS invoice (so RKS is unchanged) and for a Kinetic
-- freight invoice; a Kinetic NVOCC invoice (booking_id set) keeps Kinetic's own approval rules (KP4), as notes already do (0839).
-- "No approval needed (RKS)" becomes "(<company short name>)": still exactly "(RKS)" on RKS.
-- Already done in KR1 (1260/1262), nothing here: rate cards Admin only, vendor-lines buy side, Kinetic's own PI series.
-- Proforma at Kinetic (S9) is left as it is: a question for PM.
-- Each replacement must hit exactly once or the whole file stops. Old definitions kept in public._functions_1265_before.

create or replace function public._co_short(p_tenant uuid) returns text
language sql stable security definer set search_path = public as $f$
  select case when public.is_rks_tenant(p_tenant) then 'RKS'
              when public.kl_tenant(p_tenant) then 'Kinetic'
              else coalesce((select split_part(t.name, ' ', 1) from public.tenants t where t.id = p_tenant), 'company') end
$f$;
revoke all on function public._co_short(uuid) from public, anon;
grant execute on function public._co_short(uuid) to authenticated;

create table if not exists public._functions_1265_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('request_invoice_change', 'request_invoice_discount', 'submit_purchase_invoice', 'submit_quotation');
revoke all on public._functions_1265_before from anon, authenticated;

do $m$
declare
  c record; v_def text; v_new text; f text;
begin
  if (select count(*) from public._functions_1265_before) <> 4 then raise exception '1265: expected 4 functions, found %.', (select count(*) from public._functions_1265_before); end if;
  for f in select distinct name from public._functions_1265_before loop
    select def into v_new from public._functions_1265_before where name = f;
    for c in select * from (values
        ('request_invoice_change', 'if public.is_rks_tenant(i.tenant_id) then  -- 1161: no approval for any invoicing step on RKS',
                                   'if public.ff_rks_invoice(i.tenant_id, i.booking_id) then  -- 1161/1265: no approval for any invoicing step (RKS, Kinetic freight)'),
        ('request_invoice_change', '''No approval needed (RKS)''',
                                   '''No approval needed ('' || public._co_short(i.tenant_id) || '')'''),
        ('request_invoice_discount', 'if public.is_rks_tenant(inv.tenant_id) then  -- 1161: no approval for any invoicing step on RKS',
                                     'if public.ff_rks_invoice(inv.tenant_id, inv.booking_id) then  -- 1161/1265: no approval (RKS, Kinetic freight)'),
        ('request_invoice_discount', '''No approval needed (RKS) · ''',
                                     '''No approval needed ('' || public._co_short(inv.tenant_id) || '') · '''),
        ('submit_purchase_invoice', 'if public.is_rks_tenant(s.tenant_id) and not v_usd then  -- 1161: no approval for an INR purchase invoice on RKS',
                                    'if public.ff_rules_tenant(s.tenant_id) and not v_usd then  -- 1161/1265: no approval for an INR purchase invoice (RKS, Kinetic)'),
        ('submit_purchase_invoice', 'case when public.is_rks_tenant(s.tenant_id) then ''Type the USD rate: purchase invoice ''',
                                    'case when public.ff_rules_tenant(s.tenant_id) then ''Type the USD rate: purchase invoice '''),
        ('submit_quotation', 'if v_margin < 0 and public.is_rks_tenant(q.tenant_id) and not public.is_admin() then',
                             'if v_margin < 0 and public.ff_rules_tenant(q.tenant_id) and not public.is_admin() then'),
        ('submit_quotation', 'if v_margin < 0 and not (public.is_rks_tenant(q.tenant_id) and public.is_admin()) then',
                             'if v_margin < 0 and not (public.ff_rules_tenant(q.tenant_id) and public.is_admin()) then')
      ) as t(fn, old_text, new_text) where t.fn = f
    loop
      if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
        raise exception '1265: % does not contain the expected text exactly once; nothing changed.', c.fn;
      end if;
      v_new := replace(v_new, c.old_text, c.new_text);
    end loop;
    execute v_new;
  end loop;
  -- only the purchase invoice series check may still name RKS
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('request_invoice_change', 'request_invoice_discount', 'submit_quotation') and p.prosrc like '%is_rks_tenant(%') > 0
     or (select (length(prosrc) - length(replace(prosrc, 'is_rks_tenant(', ''))) / length('is_rks_tenant(') from pg_proc
          where pronamespace = 'public'::regnamespace and proname = 'submit_purchase_invoice') <> 1 then
    raise exception '1265: an RKS-only check is left (or the series check was lost).';
  end if;
end $m$;
