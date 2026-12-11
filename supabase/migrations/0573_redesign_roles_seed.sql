-- 0573 (RKS redesign, T4): load the existing ticks as lines and create the default roles per company with starting ticks
-- (from the spec's "Default ticks per role", matched by page). Nobody is put in a role here; nothing reads these yet.
begin;

-- 1. lines. RKS = rks+both, Kinetic = kinetic+both, Fedrex = fedrex.
insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page,
       case when c.kind in ('page','section','field','button') then c.kind when c.key like '%.view' then 'page' else 'button' end,
       c.key ~ '^(soa\.|rb\.rates\.agent|rb\.rates\.profit|rb\.costing|rb\.vendor_bills|rep\.profit|settings\.(users|access|safety_bin)|appr\.type\.(soa|vendor_bill))',
       c.key ~ '^(soa\.|rb\.rates\.|rb\.costing|rb\.vendor_bills|rep\.profit|appr\.type\.(soa|vendor_bill))',
       c.requires, c.sort
  from public.access_catalogue c
  join public.tenants t on (c.company = 'rks' and t.id = '1aca8f16-a17c-4a99-96a9-a67302d0a430')
                        or (c.company = 'kinetic' and t.id = '346b813c-572d-487a-ba55-e800f04753fd')
                        or (c.company = 'both' and t.id in ('1aca8f16-a17c-4a99-96a9-a67302d0a430','346b813c-572d-487a-ba55-e800f04753fd'))
                        or (c.company = 'fedrex' and t.id = '20a3e5df-6695-4991-9d50-5f7cadbd57f8')
on conflict do nothing;

-- 2. roles
insert into public.roles (company_id, name, is_admin, sort)
select t.id, r.name, r.is_admin, r.sort from public.tenants t
join (values
 ('1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid,'Admin',true,0),('1aca8f16-a17c-4a99-96a9-a67302d0a430','Documentation',false,1),('1aca8f16-a17c-4a99-96a9-a67302d0a430','Ops / MNR',false,2),
 ('1aca8f16-a17c-4a99-96a9-a67302d0a430','Accounts',false,3),('1aca8f16-a17c-4a99-96a9-a67302d0a430','Sales',false,4),('1aca8f16-a17c-4a99-96a9-a67302d0a430','Read-only',false,5),
 ('346b813c-572d-487a-ba55-e800f04753fd','Admin',true,0),('346b813c-572d-487a-ba55-e800f04753fd','Documentation',false,1),('346b813c-572d-487a-ba55-e800f04753fd','MNR / Operations',false,2),
 ('346b813c-572d-487a-ba55-e800f04753fd','Accounts',false,3),('346b813c-572d-487a-ba55-e800f04753fd','Sales',false,4),('346b813c-572d-487a-ba55-e800f04753fd','HR',false,5),('346b813c-572d-487a-ba55-e800f04753fd','Read-only',false,6),
 ('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Admin',true,0),('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Operations',false,1),('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Documentation',false,2),
 ('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Accounts',false,3),('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Management',false,4),('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Read-only',false,5)
) as r(cid, name, is_admin, sort) on r.cid = t.id
on conflict do nothing;

-- 3. starting ticks per role: pages the role can edit (E) and only see (S). Admin-only lines are skipped.
do $do$
declare r record; rule record;
begin
  for rule in
    select * from (values
      ('1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid,'Documentation',array['Home','Bookings (RKS)','Booking (RKS)','Tracker','Detention','DSR','Everywhere','Masters','Master Data','Approvals'],array['Customers / Parties','Agents','Reports','Settings']),
      ('1aca8f16-a17c-4a99-96a9-a67302d0a430','Ops / MNR',array['Home','Bookings (RKS)','Booking (RKS)','Tracker','Detention','DSR','Everywhere','Masters','Master Data','Approvals'],array['Customers / Parties','Agents','Reports','Settings']),
      ('1aca8f16-a17c-4a99-96a9-a67302d0a430','Accounts',array['Accounts / Invoicing','Home','Everywhere','Approvals'],array['Bookings (RKS)','Booking (RKS)','Tracker','Detention','DSR','Customers / Parties','Agents','Reports','Settings','Masters','Master Data']),
      ('1aca8f16-a17c-4a99-96a9-a67302d0a430','Sales',array['Home','Bookings (RKS)','Booking (RKS)','Tracker','Detention','DSR','Everywhere','Reports','Customers / Parties','Approvals'],array['Agents','Masters','Master Data','Settings','Accounts / Invoicing']),
      ('1aca8f16-a17c-4a99-96a9-a67302d0a430','Read-only',array[]::text[],array['Home','Bookings (RKS)','Booking (RKS)','Tracker','Detention','DSR','Everywhere','Customers / Parties','Agents','Approvals','Reports','Masters','Master Data','Settings']),
      ('346b813c-572d-487a-ba55-e800f04753fd','Documentation',array['Home','Bookings (Kinetic)','Booking (Kinetic NVOCC)','Booking (Kinetic Freight)','Tracker','Detention','Everywhere','Approvals'],array['MNR (containers)','Agents','Customers / Parties','Reports','Masters','Settings']),
      ('346b813c-572d-487a-ba55-e800f04753fd','MNR / Operations',array['Home','Bookings (Kinetic)','Booking (Kinetic NVOCC)','Booking (Kinetic Freight)','Tracker','Detention','MNR (containers)','Everywhere','Approvals'],array['Agents','Customers / Parties','Reports','Masters','Settings']),
      ('346b813c-572d-487a-ba55-e800f04753fd','Accounts',array['Accounts / Invoicing','Home','Everywhere'],array['Bookings (Kinetic)','Booking (Kinetic NVOCC)','Booking (Kinetic Freight)','Tracker','MNR (containers)','Agents','Customers / Parties','Reports','Masters','Settings']),
      ('346b813c-572d-487a-ba55-e800f04753fd','Sales',array['Home','Bookings (Kinetic)','Booking (Kinetic NVOCC)','Booking (Kinetic Freight)','Tracker','Customers / Parties','Everywhere'],array['Agents','Reports','Masters','Settings','MNR (containers)']),
      ('346b813c-572d-487a-ba55-e800f04753fd','HR',array['HR','Home','Everywhere'],array['Settings']),
      ('346b813c-572d-487a-ba55-e800f04753fd','Read-only',array[]::text[],array['Home','Bookings (Kinetic)','Booking (Kinetic NVOCC)','Booking (Kinetic Freight)','Tracker','Detention','MNR (containers)','Everywhere','Agents','Customers / Parties','Approvals','Reports','Masters','Settings']),
      ('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Operations',array['Home','Job orders','Yard','Delivery'],array['Reports','Setup']),
      ('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Documentation',array['Home','Job orders','Yard','Delivery'],array['Setup']),
      ('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Accounts',array['Billing','Home'],array['Job orders','Yard','Delivery','Reports','Setup']),
      ('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Management',array[]::text[],array['Home','Job orders','Yard','Delivery','Billing','Reports']),
      ('20a3e5df-6695-4991-9d50-5f7cadbd57f8','Read-only',array[]::text[],array['Home','Job orders','Yard','Delivery'])
    ) as x(cid, role_name, e_pages, s_pages)
  loop
    insert into public.role_grants (role_id, company_id, item_key, see, edit)
    select ro.id, rule.cid, i.key, true, (i.page = any(rule.e_pages) and i.key like '%.use')
      from public.roles ro join public.access_items i on i.company_id = ro.company_id
     where ro.company_id = rule.cid and ro.name = rule.role_name and not i.admin_only
       and (i.page = any(rule.e_pages) or i.page = any(rule.s_pages))
    on conflict do nothing;
  end loop;
end $do$;

commit;
