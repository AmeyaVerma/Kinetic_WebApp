-- A second run stops here and changes nothing; 3647_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3647 and signature = '(done)') then raise exception '3647 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3647 Unbilled bookings: one list for Home, Invoicing and Finance at Kinetic too (B6), by the switch unbilled_one_list. RKS and Fedrex get what they got.
--   Kinetic: exports from the day they sailed, imports from the day they arrived, a closed booking always; until the tax invoice is made (a proforma does not bill it).
--   NVOCC needs a freight invoice and a local invoice; freight the agent abroad collects is not asked for. An invoice of the old ERP counts as billed.
--   rks_unbilled() keeps its columns and gains kind (freight or nvocc) and missing_part (freight, local or both; empty for RKS).
create or replace function pg_temp.swap(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int; i int; -- pairs: the text as it stands (exactly once), the text in its place
begin
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  for i in 1 .. array_length(p, 1) / 2 loop
    n := (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[2 * i - 1], 80); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  execute d;
end $s$;

create function public._kl_unbilled(p_tenant uuid) returns table(booking_id uuid, kind text, sailed date, proforma boolean, missing_part text)
language sql stable security definer set search_path to 'public' as $function$
  with f as materialized (select f.booking_id, f.sailed, f.proforma from public._rks_unbilled(p_tenant) f),
  b as materialized (
    select x.id, x.direction, coalesce(case when x.direction = 'Import' then s.steps -> 5 ->> 'on' else s.steps -> 3 ->> 'on' end::text, public.kl_local_date(case when x.direction = 'Import' then x.eta else x.etd end)::text)::date sailed,
           not (public._freight_terms(x.freight_terms) is not distinct from case when x.direction = 'Import' then 'Prepaid' else 'Collect' end
                and not public._kl_we_are_agent_on(x.tenant_id, case when x.direction = 'Import' then x.pol else x.pod end, coalesce(x.booking_date, public.kl_local_date(x.created_at)))) ours
      from public.bookings x join public._kl_stages(p_tenant) s on s.booking_id = x.id
     where x.tenant_id = p_tenant and x.module = 'nvocc' and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false)
       and (s.closed or s.stage_no >= case when x.direction = 'Import' then 5 else 3 end)),
  i as materialized (
    select i.booking_id, bool_or(i.doc_kind = 'Tax Invoice' and not i.made_in_erp) old, bool_or(i.doc_kind = 'Proforma') pf,
           bool_or(i.doc_kind = 'Tax Invoice' and i.made_in_erp and coalesce(i.status, '') <> 'Draft' and 'freight' = any (public._kl_invoice_kinds(i.id))) fr,
           bool_or(i.doc_kind = 'Tax Invoice' and i.made_in_erp and coalesce(i.status, '') <> 'Draft' and 'local' = any (public._kl_invoice_kinds(i.id))) lo
      from public.invoices i join b on b.id = i.booking_id
     where i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void') group by 1)
  select f.booking_id, 'freight', case when s.booking_type = 'Import' then coalesce(g.arrived_on, g.eta) else f.sailed end, f.proforma, 'both'
    from f join public.ff_shipments s on s.id = f.booking_id join public.rks_booking_stages() g on g.ff_id = s.id
   where s.booking_type is distinct from 'Import' or g.stage_no >= 3 or coalesce(s.lc_closed, false) or s.closed_at is not null
  union all
  select b.id, 'nvocc', b.sailed, coalesce(i.pf, false), case when b.ours and not coalesce(i.fr, false) and not coalesce(i.lo, false) then 'both' when b.ours and not coalesce(i.fr, false) then 'freight' else 'local' end
    from b left join i on i.booking_id = b.id where not coalesce(i.old, false) and (b.ours and not coalesce(i.fr, false) or not coalesce(i.lo, false))
$function$;
revoke all on function public._kl_unbilled(uuid) from public, anon, authenticated;

do $m$
declare d text := pg_get_functiondef('public.rks_unbilled()'::regprocedure); i int; p text[] := array[
  $a$proforma boolean)$a$, $b$proforma boolean, kind text, missing_part text)$b$,
  $a$not public.is_rks_tenant(v_t) or not ($a$, $b$not public.feature_on(v_t, 'unbilled_one_list') or not ($b$,
  $a$  return query select u.booking_id$a$, $b$  if not public.is_rks_tenant(v_t) then
    return query select u.booking_id, coalesce(s.ref, n.booking_ref)::text, coalesce(s.customer_name, n.booking_party_name)::text, u.sailed, greatest((now() at time zone 'Asia/Kolkata')::date - u.sailed, 0), u.proforma, u.kind, u.missing_part
      from public._kl_unbilled(v_t) u left join public.ff_shipments s on s.id = u.booking_id left join public.bookings n on n.id = u.booking_id order by u.sailed nulls last, 2;
    return;
  end if;
  return query select u.booking_id$b$,
  $a$u.proforma from public._rks_unbilled(v_t)$a$, $b$u.proforma, 'freight'::text, null::text from public._rks_unbilled(v_t)$b$];
begin
  insert into public._functions_before (migration, signature, body) values (3647, 'unbilled', d);
  for i in 1 .. array_length(p, 1) / 2 loop
    if (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]) <> 1 then raise exception '3647: public.rks_unbilled() is not as expected near: %', left(p[2 * i - 1], 60); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  drop function public.rks_unbilled();
  execute d;
end $m$;
revoke all on function public.rks_unbilled() from public, anon;
grant execute on function public.rks_unbilled() to authenticated, service_role;

select pg_temp.swap(3647, 'public._fin_core_fin_unbilled_jobs(text,date,date,date)', $a$      join public.ff_shipments s on s.id = x.booking_id
     where s.parent_id is null and x.status !~* 'cancel' and x.first_tax_invoice is null$a$, $b$      left join public.ff_shipments s on s.id = x.booking_id
      cross join lateral (select not public.is_rks_tenant(x.tenant_id) and public.feature_on(x.tenant_id, 'unbilled_one_list') and x.tenant_id = public.auth_tenant_id() own) k
     where case when k.own then x.booking_id in (select u.booking_id from public._kl_unbilled(x.tenant_id) u) else s.id is not null and s.parent_id is null and x.status !~* 'cancel' and x.first_tax_invoice is null$b$,
  $a$x.sailed <= coalesce(p_today, current_date) end),$a$, $b$x.sailed <= coalesce(p_today, current_date) end end),$b$,
  $a$b.booking_customer, s.booking_type, s.mode, b.lane, b.agent, b.status, b.sailed, b.made,
         case$a$, $b$b.booking_customer, coalesce(s.booking_type, initcap(split_part(b.service, ' ', 2))), coalesce(s.mode, 'NVOCC'), b.lane, b.agent, b.status, b.sailed, b.made,
         case$b$,
  $a$    from b join public.ff_shipments s on s.id = b.booking_id$a$, $b$    from b left join public.ff_shipments s on s.id = b.booking_id$b$,
  $a$b.booking_customer, s.booking_type, s.mode, b.lane, b.agent, b.status, b.sailed, b.made
   order$a$, $b$b.booking_customer, b.service, s.booking_type, s.mode, b.lane, b.agent, b.status, b.sailed, b.made
   order$b$);

insert into public._functions_before (migration, signature, body) values (3647, '(done)', 'select 1');
notify pgrst, 'reload schema';
