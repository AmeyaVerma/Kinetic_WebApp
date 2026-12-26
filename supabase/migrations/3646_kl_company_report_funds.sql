-- A second run stops here and changes nothing; 3646_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3646 and signature = '(done)') then raise exception '3646 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3646 Company report, Funds, for NVOCC (B5): what an open booking still needs and still brings, from the same lines as the profit (3640).
--   Needed: slot cost typed and no slot invoice in yet; terminal, port, haulage and other costs typed and not invoiced yet. Coming: the freight and local charges typed for the customer and not billed yet;
--   freight the agent abroad collects is not billed here, so it is not coming. As typed, without GST; nothing is guessed: what is not typed is named as missing.
--   Only when nv_profit is on. RKS and Fedrex get the report they got.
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

create function public._kl_nv_funds(p_tenant uuid) returns table(booking_id uuid, day date, terms text, slot numeric, other numeric, coming numeric, missing text[])
language sql stable security definer set search_path to 'public' as $function$
  with b as materialized (
    select x.id, public.kl_local_date(case when x.direction = 'Import' then x.eta else x.etd end) d, public._freight_terms(x.freight_terms) t,
           not (public._freight_terms(x.freight_terms) is not distinct from case when x.direction = 'Import' then 'Prepaid' else 'Collect' end
                and not public._kl_we_are_agent_on(x.tenant_id, case when x.direction = 'Import' then x.pol else x.pod end, coalesce(x.booking_date, public.kl_local_date(x.created_at)))) ours, public._kl_nv_day(x) dd
      from public.bookings x where x.tenant_id = p_tenant and x.module = 'nvocc' and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false)
       and not exists (select 1 from public.booking_milestones m where m.booking_id = x.id and m.key = 'lc_close' and m.completed_at is not null)),
  m as materialized (select n.* from public._kl_nv_money(p_tenant) n join b on b.id = n.booking_id),
  c as (select m.booking_id bk, bool_or(m.part = 'slot') has_slot, sum(m.inr) filter (where m.doc_kind = 'Typed' and m.part = 'slot') slot, sum(m.inr) filter (where m.doc_kind = 'Typed' and m.part not in ('slot', 'rebate')) other,
               bool_or(m.doc_kind = 'Typed' and m.inr is null) nofx from m where m.side = 'cost' group by 1),
  i as (select v.booking_id bk, bool_or('freight' = any (k.a)) fr, bool_or('local' = any (k.a) or not v.made_in_erp) lo, bool_or(not v.made_in_erp) old
          from public.invoices v join b on b.id = v.booking_id cross join lateral (select public._kl_invoice_kinds(v.id) a) k
         where v.type = 'AR' and v.doc_kind in ('Proforma', 'Tax Invoice') and v.deleted_at is null and v.cancelled_at is null and not coalesce(v.is_test, false) and coalesce(v.status, '') not in ('Cancelled', 'Void') group by 1),
  s as (select g.booking_id bk, sum(q.v) filter (where q.f) fr, sum(q.v) filter (where not q.f) lo, bool_or(q.v is null) nofx
          from public.booking_charges g join b on b.id = g.booking_id
          cross join lateral (select g.charge_name ilike '%ocean freight%' f, g.amount * public._kl_fx_near(p_tenant, coalesce(g.currency, 'INR'), b.dd) v) q
         where g.type = 'sell' and coalesce(g.amount, 0) <> 0 and g.charge_name not ilike '%rebate%' group by 1)
  select b.id, b.d, b.t, case when coalesce(c.has_slot, false) then round(coalesce(c.slot, 0), 2) end, round(coalesce(c.other, 0), 2),
         round(case when b.ours and not coalesce(i.fr or i.old, false) then coalesce(s.fr, 0) else 0 end + case when not coalesce(i.lo, false) then coalesce(s.lo, 0) else 0 end, 2),
         array_remove(array[case when b.t is null then 'Prepaid or Collect' end, case when not coalesce(c.has_slot, false) then 'Slot cost' end, case when b.ours and not coalesce(i.fr or i.old, false) and s.fr is null then 'Sell' end,
           case when coalesce(c.nofx, false) or coalesce(s.nofx, false) then 'Exchange rate' end, case when b.d is null then 'ETD or ETA' end], null)
    from b left join c on c.bk = b.id left join i on i.bk = b.id left join s on s.bk = b.id
$function$;
revoke all on function public._kl_nv_funds(uuid) from public, anon, authenticated;
select pg_temp.swap(3646, 'public.md_company_report()', $a$       'profit_month', coalesce((select$a$, $b$       'nv_funds', case when public.kl_tenant(v_t) and public.feature_on(v_t, 'nv_profit') then coalesce((select jsonb_agg(jsonb_build_object('ff', u.booking_id, 'day', u.day, 'terms', u.terms, 'slot', u.slot, 'other', u.other, 'coming', u.coming, 'missing', to_jsonb(u.missing))) from public._kl_nv_funds(v_t) u), '[]'::jsonb) end,
       'profit_month', coalesce((select$b$);

insert into public._functions_before (migration, signature, body) values (3646, '(done)', 'select 1');
notify pgrst, 'reload schema';
