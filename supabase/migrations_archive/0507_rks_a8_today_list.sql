-- 0507 (RKS 10 Dec spec, A8 + A26): the Today list on Home. Worked out live by rks_today_items(); each person's Not today / Done marks live in rks_today_state.
-- No Sell, Buy, Rebate or Profit figure is returned. No "Assign to" rows (Siddharth, 11 Dec). Not today hides a row until tomorrow morning; the 3rd Not today
-- on the same item moves it to Overdue and raises it on the Warning tab (A2); Done removes it for good. Test bookings are never listed.
create table if not exists public.rks_today_state (
  user_id uuid not null, tenant_id uuid not null references public.tenants(id), item_key text not null, item_title text not null default '', link text not null default '/',
  not_today_on date, not_today_n integer not null default 0, done boolean not null default false, updated_at timestamptz not null default now(),
  primary key (user_id, item_key)
);
alter table public.rks_today_state enable row level security;
drop policy if exists rks_today_state_own on public.rks_today_state;
create policy rks_today_state_own on public.rks_today_state for all to authenticated
  using (user_id = auth.uid() and tenant_id = public.auth_tenant_id()) with check (user_id = auth.uid() and tenant_id = public.auth_tenant_id());
grant select, insert, update on public.rks_today_state to authenticated;

create or replace function public.rks_today_mark(p_key text, p_title text, p_link text, p_action text)
returns void language plpgsql security invoker set search_path to 'public'
as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if public.auth_tenant_id() is null then raise exception 'Not signed in to a company'; end if;
  if p_action not in ('not_today', 'done') then raise exception 'Unknown action'; end if;
  insert into public.rks_today_state (user_id, tenant_id, item_key, item_title, link) values (auth.uid(), public.auth_tenant_id(), p_key, left(coalesce(p_title, ''), 200), left(coalesce(p_link, '/'), 200))
  on conflict (user_id, item_key) do nothing;
  if p_action = 'done' then
    update public.rks_today_state set done = true, updated_at = now() where user_id = auth.uid() and item_key = p_key;
  else
    update public.rks_today_state set not_today_n = not_today_n + case when not_today_on = v_today then 0 else 1 end, not_today_on = v_today, item_title = left(coalesce(p_title, ''), 200), link = left(coalesce(p_link, '/'), 200), updated_at = now()
     where user_id = auth.uid() and item_key = p_key;
  end if;
end $$;
revoke all on function public.rks_today_mark(text, text, text, text) from public, anon;
grant execute on function public.rks_today_mark(text, text, text, text) to authenticated;

-- ff_steps_raw() is not open to signed-in users, so the document checks go through this small helper (company-checked, answers yes/no only).
-- p_codes null = every required step that has document slots; otherwise only those step codes. True when a slot has no live file.
create or replace function public.rks_step_docs_missing(p_ff uuid, p_codes text[] default null)
returns boolean language sql stable security definer set search_path to 'public'
as $$
  select exists (
    select 1 from public.ff_shipments f join public.ff_steps_raw(f.id) s on true
     where f.id = p_ff and f.tenant_id = public.auth_tenant_id() and s.doc_slots is not null
       and (case when p_codes is null then not coalesce(s.optional, false) else s.code = any (p_codes) end)
       and exists (select 1 from unnest(s.doc_slots) sl where not exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = f.id and d.slot = sl and d.deleted_at is null))
  );
$$;
revoke all on function public.rks_step_docs_missing(uuid, text[]) from public, anon;
grant execute on function public.rks_step_docs_missing(uuid, text[]) to authenticated;

create or replace function public.rks_today_items()
returns table (item_key text, band text, title text, detail text, n integer, link text, not_today_n integer)
language plpgsql stable security invoker set search_path to 'public'
as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_pm date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')) - interval '1 month')::date; v_n int;
begin
  if v_t is null or not exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%') then return; end if;
  return query
  with items as (
    -- Overdue
    select 'etd_passed:' || w.ff_id::text as k, 'overdue'::text as bd, 'ETD passed, not sailed'::text as ti, coalesce(w.ref, '') as de, 1 as nn, '/freight/' || w.ff_id::text as lk
      from public.rks_warnings() w where w.rule = 'etd_passed'
    union all
    select 'soa_draft:' || m.id::text, 'overdue', 'SOA in Draft for more than 7 days', to_char(m.month, 'Mon YYYY'), 1, '/soa'
      from public.soa_months m where m.tenant_id = v_t and lower(m.status) = 'draft' and m.created_at < now() - interval '7 days'
        and (public.is_admin() or public.can('soa.page.view'))
    union all
    select 'warnings', 'overdue', 'Warnings to fix', '', count(*)::int, '/' from public.rks_warnings() w where w.rule <> 'etd_passed' having count(*) > 0
    -- Today
    union all
    select 'etd_today:' || f.id::text, 'today', 'ETD today', f.ref, 1, '/freight/' || f.id::text
      from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and coalesce(f.pol_etd, f.etd)::date = v_today
    union all
    select 'fx_today', 'today', 'Enter today''s exchange rate', '', 1, '/' from public.rks_warnings() w where w.rule = 'fx_rate'
    -- This week
    union all
    select 'docs_soon:' || f.id::text, 'week', 'ETD within 3 days, documents incomplete', f.ref, 1, '/freight/' || f.id::text || '?tab=documents'
      from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and coalesce(f.pol_etd, f.etd)::date between v_today and v_today + 3
       and public.rks_step_docs_missing(f.id)
    union all
    select 'arriving:' || f.id::text, 'week', 'Arriving at port within 7 days', f.ref, 1, '/freight/' || f.id::text
      from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and f.booking_type = 'Import' and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date between v_today and v_today + 7
    union all
    select 'agent_soa_missing', 'week', 'Agent SOAs for ' || to_char(v_pm, 'Mon YYYY') || ' not made', '', count(*)::int, '/soa'
      from public.agents a where a.tenant_id = v_t and (public.is_admin() or public.can('soa.page.view'))
       and not exists (select 1 from public.soa_months m where m.agent_id = a.id and m.month = v_pm)
       and not exists (select 1 from public.soa_nothing_to_settle z where z.agent_id = a.id and z.month = v_pm)
      having count(*) > 0
  )
  select i.k, case when coalesce(s.not_today_n, 0) >= 3 then 'overdue' else i.bd end, i.ti, i.de, i.nn, i.lk, coalesce(s.not_today_n, 0)
    from items i left join public.rks_today_state s on s.user_id = auth.uid() and s.item_key = i.k
   where not coalesce(s.done, false) and (s.not_today_on is distinct from v_today or coalesce(s.not_today_n, 0) >= 3)
   order by 2, 4;
end $$;
revoke all on function public.rks_today_items() from public, anon;
grant execute on function public.rks_today_items() to authenticated;

-- A26: the 3rd Not today also raises a warning on the Warning tab (A2).
do $fix$ declare d text := pg_get_functiondef('public.rks_warnings'::regproc);
begin
  if position('not_today' in d) = 0 then
    execute replace(d, E'  union all\n  select ''fx_rate''', E'  union all\n  select ''not_today'', null::uuid, null::text, s.item_title || '' was put off 3 times'', ''home'' from public.rks_today_state s where s.user_id = auth.uid() and s.not_today_n >= 3 and not s.done\n  union all\n  select ''fx_rate''');
  end if;
end $fix$;
