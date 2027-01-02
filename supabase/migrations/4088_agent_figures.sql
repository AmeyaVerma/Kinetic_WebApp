-- 4088 (kr/163): the Agents page (January change 24), RKS and Kinetic, Admins only. Per booking: the day the booking went to the agent, the day the line's booking
-- confirmation came, and the rebate that is the booking's agent's credit to us (rebate x containers; a rebate we give, or one from another party, is not).
-- Bookings, TEUs and lines come from company_figures (4083), rates from rates_board (4084). Nothing is stored. Undo: 4088_undo.sql
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4088) then raise exception '4088 has already been run'; end if;
  if not exists (select 1 from public._functions_before where migration = 4084) then raise exception 'Run 4084 first'; end if;
end $$;
insert into public._functions_before (migration, signature, body) values (4088, '(done)', 'select 1');

create function public.agent_figures() returns jsonb language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin(); v_usd numeric := public.fin_rate(v_t, 'USD', (now() at time zone 'Asia/Kolkata')::date);
begin
  return jsonb_build_object('usd', v_usd, 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
    select s.id, s.dsr_booking_request_sent::date sent, s.dsr_booking_confirmed::date conf,
           (select round(sum(public.agent_side_rebate(s.id, r.rebate_rate, r.rebate_direction, r.rebate_party_id) * coalesce(q.n, 0) / case when coalesce(r.currency, 'USD') = 'USD' then 1 else v_usd end), 2)
              from public.ff_agent_rates r left join public.rks_booking_box_types(s.id) q on q.size_type = r.container_type where r.ff_shipment_id = s.id and r.rebate_rate > 0) rebate
      from public.ff_shipments s where s.tenant_id = v_t and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled'
    union all
    select b.id, null, null, round(p.rebate_rate * public._nv_box_count(b.id), 2)
      from public.bookings b join public.booking_rate_parts p on p.booking_id = b.id and p.rebate_rate > 0 where b.tenant_id = v_t and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)) x
    where x.sent is not null or x.conf is not null or x.rebate > 0), '[]'::jsonb));
end $f$;
revoke all on function public.agent_figures() from public, anon, authenticated;
grant execute on function public.agent_figures() to authenticated;
notify pgrst, 'reload schema';
