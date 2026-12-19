-- 0271 (8 Dec 2026): R4. Admin-only money per booking for the agent Reports tab and Reports > By agent. Needs 0268 and 0269.
-- One function, one source: the same _stmt_fig the statements use, so the report and the SOA can never disagree. Anyone who is not an Admin with agents_soa is refused.
begin;
create or replace function public.agent_report_money(p_agent uuid default null, p_from date default null, p_to date default null)
returns table (ship uuid, agent_id uuid, agent text, req date, sell_usd numeric, buy_usd numeric, rebate_usd numeric, profit_usd numeric, unconverted boolean, missing boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.stmt_admin();
  return query
  select s.id, s.agent_ref, a.name, f.req, f.sell_usd, f.buy_usd, f.rebate_usd, f.sell_usd + f.rebate_usd - f.buy_usd, f.unconverted, f.missing
    from public.ff_shipments s
    join public.agents a on a.id = s.agent_ref
    cross join lateral public._stmt_fig(s.id) f
   where s.tenant_id = public.auth_tenant_id() and s.agent_ref is not null and (p_agent is null or s.agent_ref = p_agent)
     and s.deleted_at is null and coalesce(s.is_test, false) = false and s.parent_id is null and s.cancelled_at is null
     and (p_from is null or f.req >= p_from) and (p_to is null or f.req <= p_to);
end $$;
revoke all on function public.agent_report_money(uuid, date, date) from public, anon;
grant execute on function public.agent_report_money(uuid, date, date) to authenticated, service_role;
commit;
