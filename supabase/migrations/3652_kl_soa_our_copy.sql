-- A second run stops here and changes nothing; 3652_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3652 and signature = '(done)') then raise exception '3652 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3652 The NVOCC agent SOA, the rest (B9).
--   Our copy: sales, slot cost, other costs and margin of each booking on the statement, from the one NVOCC profit (3640). Admins only. The agent's copy is the sheet it was: it has none of them.
--   A statement that holds a booking without Prepaid or Collect is refused when it is sent, as at RKS: who collected the freight is not known.
--   The note on agents not settled also names an agent with bookings last month and no agreement: nothing was ever sent to him either.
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

create function public.kl_settlement_our_copy(p_settlement uuid) returns table(booking_id uuid, sales numeric, slot numeric, other_costs numeric, margin numeric, missing text[])
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ten uuid := public.kl_agency_admin();
begin
  if not public.kl_sees_profit() then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.kl_settlements s where s.id = p_settlement and s.tenant_id = v_ten) then raise exception 'Statement not found.'; end if;
  if not public.feature_on(v_ten, 'nv_profit') then return; end if;
  return query
  select p.booking_id, p.income, k.slot, k.other, case when cardinality(p.missing) = 0 then p.profit end, p.missing
    from public._kl_nv_profit_all(v_ten) p
    cross join lateral (select sum((x ->> 'inr')::numeric) filter (where x ->> 'part' = 'slot') slot, coalesce(sum((x ->> 'inr')::numeric) filter (where x ->> 'part' <> 'slot'), 0) other from jsonb_array_elements(coalesce(p.parts, '[]')) x where x ->> 'side' = 'cost') k
   where p.booking_id in (select l.booking_id from public.kl_settlement_lines l where l.settlement_id = p_settlement and not l.removed);
end $function$;
revoke all on function public.kl_settlement_our_copy(uuid) from public, anon;
grant execute on function public.kl_settlement_our_copy(uuid) to authenticated;

select pg_temp.swap(3652, 'public.kl_settlement_send(uuid)', $a$  if not exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed) then$a$,
$b$  select string_agg(b.booking_ref, ', ' order by b.booking_ref) into v_old from public.bookings b
   where b.tenant_id = v_ten and public._freight_terms(b.freight_terms) is null and (b.id in (select l.booking_id from public.kl_settlement_lines l where l.settlement_id = p_settlement and not l.removed)
      or b.id in (select k.id from public._kl_soa_bookings(v_ten, s.agent_id) k where k.day >= s.month and k.day < (s.month + interval '1 month')::date
                   and public._kl_soa_takes(v_ten, s.agent_id, s.id, s.month, k.id, k.day)));
  if v_old is not null then raise exception 'Prepaid or Collect is not set on %. Set it first: it says who collected the freight.', v_old using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed) then$b$);

select pg_temp.swap(3652, 'public.kl_agents_unsettled(uuid)', $a$   where not exists (select 1 from public.kl_settlements s where s.tenant_id = v_ten and s.agent_id = g.agent_id and s.month = m.mon)
$a$, $b$   where not exists (select 1 from public.kl_settlements s where s.tenant_id = v_ten and s.agent_id = g.agent_id and s.month = m.mon)
  union all -- 3652: bookings last month and no agreement at all
  select a.id, a.name, null::uuid, null::text, v_last, 'no agreement', null::text, null::numeric
    from public.agents a
   where a.tenant_id = v_ten and not coalesce(a.is_test, false) and (p_agent is null or a.id = p_agent)
     and not exists (select 1 from public.kl_agency_agreements x where x.tenant_id = v_ten and x.agent_id = a.id and x.status in ('active', 'terminated') and x.valid_from < v_this)
     and not exists (select 1 from public.kl_settlements s where s.tenant_id = v_ten and s.agent_id = a.id and s.month = v_last)
     and exists (select 1 from public._kl_soa_bookings(v_ten, a.id) k where k.day >= v_last and k.day < v_this)
$b$);

insert into public._functions_before (migration, signature, body) values (3652, '(done)', 'select 1');
notify pgrst, 'reload schema';
