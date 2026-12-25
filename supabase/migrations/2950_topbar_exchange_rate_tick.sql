/* Siddharth, 23 Dec: a $ button in the top bar with today's exchange rate, for Capt. Khurana, Siddharth, Seema, Sudarshan and Chitra. Admins hold every tick;
   the two staff logins get this one, at RKS and Kinetic. Its own key (not home.card.*, which switches a staff login to the Admin Home). Nothing else changes: staff
   could already read the rates. */
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('topbar.fx.view', 'rks', 'Home', 'Exchange rate button in the top bar: see', 'view', null, 4312) on conflict (key) do nothing;
insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select 'topbar.fx.view', i.company_id, 'Exchange rate button in the top bar: see', 'Home', 'page', false, false, null, 4312 from public.access_items i where i.key = 'home.card.fx.view' on conflict (company_id, key) do nothing;
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select i.company_id, m.user_id, 'topbar.fx.view', '2950: Siddharth, 23 Dec' from public.access_items i join public.memberships m on m.tenant_id = i.company_id
 where i.key = 'topbar.fx.view' and m.user_id in ('be7d3715-3883-4584-82d2-323e96d64cc8', '0137b53c-1264-43df-82ca-938a564fc977')
   and not exists (select 1 from public.access_grants x where x.tenant_id = i.company_id and x.user_id = m.user_id and x.key = 'topbar.fx.view');
do $t$
declare r record; n int;
begin
  begin
    for r in select t.id t, p.id u, p.name nm, p.name <> 'Dhananjay' want from public.tenants t join public.access_items i on i.company_id = t.id and i.key = 'topbar.fx.view' join public.memberships m on m.tenant_id = t.id join public.profiles p on p.id = m.user_id
              where p.id in ('2aee237f-6dc4-4a4a-8fc6-4d77839cd579', '75e73303-a118-4169-a636-e74549d5e03e', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'be7d3715-3883-4584-82d2-323e96d64cc8', '0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd') loop
      update public.profiles set active_tenant_id = r.t where id = r.u;
      perform set_config('request.jwt.claims', json_build_object('sub', r.u, 'role', 'authenticated')::text, true);
      if exists (select 1 from public.my_access() a where a.key = 'topbar.fx.view') <> r.want then raise exception 'F1 % %', r.nm, r.t; end if;
      perform set_config('role', 'authenticated', true);
      select count(*) into n from public.fx_rates where currency = 'USD'; perform set_config('role', 'postgres', true);
      if n = 0 then raise exception 'F2 % %', r.nm, r.t; end if;
    end loop;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
