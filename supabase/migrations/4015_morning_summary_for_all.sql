-- 4015 · A morning summary for each person, and the warning triangle's list folded into it (Siddharth, 28 Dec: "remove this, and put it in everyones morning summary in the to do list like i get,
--   containers and sailing and arriving to dhananjay, documents to chitra, accounts to sudarshan"). RKS and Kinetic; Fedrex has no morning summary and is not touched.
-- rks_morning_readers says who gets one and which departments. The reader of rks_check_settings (Siddharth) keeps every department, and so does Ameya. Each person's report is their own: what one marks "This is fine"
--   stays on the others' lists, and nobody can read another's. "Rates and approvals" goes to nobody but an Admin.
-- "Sailing and arriving" is Dhananjay's now. What only the triangle said becomes lines of the summary (_rks_mng_gaps, _kl_mng_gaps); what the summary already said is not said twice.
-- Undo: 4015_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4015 and signature = '(done)') then raise exception '4015 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4015, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create table public.rks_morning_readers (
  tenant_id uuid not null references public.tenants(id), user_id uuid not null references auth.users(id) on delete cascade, depts text[] not null check (cardinality(depts) > 0), primary key (tenant_id, user_id));
comment on table public.rks_morning_readers is '4015: who gets a morning summary besides the reader of rks_check_settings, and the departments on it.';
alter table public.rks_morning_readers enable row level security;
revoke all on public.rks_morning_readers from public, anon, authenticated; -- only through the functions below
do $r$ declare r record; v uuid; t uuid; n int; begin
  for r in select * from (values ('Dhananjay', 'staff', array['Containers', 'Sailing and arriving']), ('Chitra', 'staff', array['Documents and delivery orders']), ('Sudarshan', 'staff', array['Accounts']),
      ('Ameya', 'admin', array['Containers', 'Documents and delivery orders', 'Sailing and arriving', 'Accounts', 'Rates and approvals'])) x(who, role, depts) loop
    select count(*), min(p.id::text)::uuid into n, v from public.profiles p where split_part(p.name, ' ', 1) = r.who and p.role::text = r.role;
    if n <> 1 then raise exception '% is there % times. Nothing was changed.', r.who, n; end if;
    for t in select s.tenant_id from public.rks_check_settings s join public.memberships m on m.tenant_id = s.tenant_id and m.user_id = v loop insert into public.rks_morning_readers values (t, v, r.depts); end loop;
  end loop;
end $r$;
-- the departments of one person, null = no summary. Somebody taken out of the company gets none; "Rates and approvals" needs an Admin
create function public._rks_morning_depts(p_tenant uuid, p_user uuid) returns text[] language sql stable security definer set search_path to 'public' as $f$
  select case when exists (select 1 from public.rks_check_settings s where s.tenant_id = p_tenant and s.recipient = p_user) then array['Containers', 'Documents and delivery orders', 'Sailing and arriving', 'Accounts', 'Rates and approvals']
    else (select case when m.role::text = 'admin' then r.depts else nullif(array_remove(r.depts, 'Rates and approvals'), '{}') end from public.rks_morning_readers r join public.memberships m on m.tenant_id = r.tenant_id and m.user_id = r.user_id where r.tenant_id = p_tenant and r.user_id = p_user) end $f$;
create function public.rks_morning_mine() returns text[] language sql stable security definer set search_path to 'public' as $f$ select public._rks_morning_depts(public.auth_tenant_id(), auth.uid()) $f$;

-- ---------- what only the triangle said. Freight of both companies, then Kinetic's NVOCC. No rate and no amount in any of them
create function public._rks_mng_gaps(p_tenant uuid, p_day date) returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path to 'public' as $f$
  with b as materialized (select x.*, concat_ws(', ', x.boxes, x.customer, x.line) head, s.vessel_name, s.number_of_containers booked, s.agent_ref, s.agent_name from public._rks_mng_bookings(p_tenant, p_day) x join public.ff_shipments s on s.id = x.id),
  c as materialized (select x.ff_shipment_id id, upper(btrim(coalesce(x.container_no, ''))) no, btrim(coalesce(x.size_type, '')) size, coalesce(x.cfs_out_on, x.fpod_out_on, x.empty_dropoff_on) gone, x.discharged_on from public.ff_containers x join b on b.id = x.ff_shipment_id),
  n as (select b.id, count(c.id) rows, count(*) filter (where c.size = '') no_size, count(*) filter (where c.gone <= p_day) gone, count(*) filter (where c.discharged_on is null) not_in from b join c on c.id = b.id group by 1),
  bx as (select b.id, array_remove(array[
      case when n.no_size > 0 then 'type not set on ' || public._rks_mng_n(n.no_size, 'container') end,
      -- after sailing the missing ones already stand in "Sailed with something missing"
      case when b.booked ~ '^\s*[0-9]{1,3}\s*$' and btrim(b.booked)::int > 0 and btrim(b.booked)::int <> coalesce(n.rows, 0) and not coalesce(b.sailed_on < p_day and b.numbered < b.n, false)
        then 'the booking says ' || public._rks_mng_n(btrim(b.booked)::int, 'container') || ', ' || case when coalesce(n.rows, 0) = 0 then 'none is' when n.rows = 1 then '1 is' else n.rows || ' are' end || ' entered' end,
      (select string_agg(distinct c.no, ', ') || ' fails the check digit' from c where c.id = b.id and c.no <> '' and not public.iso6346_valid(c.no)),
      (select string_agg(distinct c.no || ' is also on ' || b2.ref, ', ') from c join c c2 on c2.no = c.no and c2.id <> c.id join b b2 on b2.id = c2.id where c.id = b.id and c.no <> '')], null) k from b left join n on n.id = b.id),
  gp as (select b.id, array_remove(array[
      case when btrim(coalesce(b.vessel_name, '')) <> '' and b.etd is null then 'ETD' end,
      case when btrim(coalesce(b.vessel_name, '')) <> '' and b.eta is null and not coalesce(b.sailed_on < p_day, false) and not coalesce(b.etd between p_day and p_day + 1, false) then 'ETA' end,
      case when b.pol is null then 'POL' end, case when b.pod is null then 'POD' end,
      case when b.btype = 'Import' and b.agent_ref is null and btrim(coalesce(b.agent_name, '')) = '' then 'agent' end], null) k from b),
  k as materialized (select * from public._rks_mng_steps(p_tenant))
  select 'm_boxes', 'm_boxes:' || b.id, array_to_string(bx.k, '|'), b.id, b.ref, b.head || ': ' || public._rks_mng_and(bx.k), null::text, 'To correct', 'amber', false, 220, '/freight/' || b.id || '?tab=containers' from b join bx on bx.id = b.id where cardinality(bx.k) > 0
  union all
  select 'm_gaps', 'm_gaps:' || b.id, array_to_string(gp.k, ','), b.id, b.ref, b.head || ': no ' || array_to_string(gp.k, ', no ') || ' entered', null, 'To fill', 'amber', false, 120, '/freight/' || b.id || '?tab=shipment' from b join gp on gp.id = b.id where cardinality(gp.k) > 0
  union all
  -- "No Port in date" says it from the 4th day when there are containers
  select 'm_came', 'm_came:' || b.id || ':' || b.eta, '', b.id, b.ref, b.head || ': ETA ' || coalesce(b.pod || ' ', '') || 'was ' || public._rks_mng_day(b.eta, p_day) || ', arrival is not entered', null, 'Did it arrive?', 'red', false, 98, '/freight/' || b.id || '?tab=lifecycle'
    from b left join n on n.id = b.id where b.btype = 'Import' and b.arrived_on is null and b.eta < p_day and not (b.eta <= p_day - 4 and coalesce(n.not_in, 0) > 0)
  union all
  -- only the papers that are due before sailing
  select 'm_papers', 'm_papers:' || b.id, m.miss, b.id, b.ref, b.head || ': sails ' || case b.etd - p_day when 0 then 'today' when 1 then 'tomorrow' else public._rks_mng_day(b.etd, p_day) end || ', not uploaded: ' || m.miss, null,
         case b.etd - p_day when 0 then 'Today' when 1 then 'Tomorrow' else b.etd - p_day || ' days' end, case when b.etd <= p_day + 1 then 'red' else 'amber' end, b.etd = p_day, 100 + b.etd - p_day, '/freight/' || b.id || '?tab=documents'
    from b cross join lateral (select string_agg(regexp_replace(st.name, ' received( from (the )?customer)?$', ''), ', ' order by st.seq) miss from public.ff_steps_raw(b.id) st where b.etd between p_day and p_day + 3 and not coalesce(st.optional, false)
      and st.code in ('exp_line_confirmed', 'exp_si', 'exp_vgm', 'exp_sb', 'exp_leo', 'exp_bl_draft', 'imp_si_draft', 'imp_bl_draft', 'imp_bl_confirm')
      and not exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = b.id and d.slot = any (st.doc_slots) and d.deleted_at is null)) m where m.miss is not null
  union all
  select 'm_doc_gone', 'm_doc_gone:' || b.id, g.names, b.id, b.ref, b.head || ': the document was deleted after the step was ticked: ' || g.names, null, 'To upload', 'red', false, 105, '/freight/' || b.id || '?tab=documents'
    from b cross join lateral (select string_agg(distinct st.name, ', ') names from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id and st.doc_slots is not null where t.ff_shipment_id = b.id and t.unticked_at is null and not coalesce(t.skipped, false)
      and exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = b.id and d.slot = any (st.doc_slots) and d.deleted_at is not null)
      and exists (select 1 from unnest(st.doc_slots) sl where not exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = b.id and d.slot = sl and d.deleted_at is null))) g where g.names is not null
  union all
  -- the DO lines above already say it when the DO is here or the vessel has arrived
  select 'm_out_no_do', 'm_out_no_do:' || b.id, n.gone::text, b.id, b.ref, b.head || ': ' || public._rks_mng_n(n.gone, 'container') || case when n.gone = 1 then ' has' else ' have' end || ' gone out, the DO is not marked released', null, 'To check', 'red', false, 106, '/freight/' || b.id || '?tab=lifecycle'
    from b join n on n.id = b.id where b.btype = 'Import' and n.gone > 0 and b.arrived_on is null and not coalesce(b.eta < p_day, false) and not exists (select 1 from k where k.id = b.id and k.code in ('imp_do_received', 'imp_do_release_cha'))
      and not exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = b.id and f.slot = 'DO' and f.deleted_at is null and f.prev_use_id is null)
  union all
  select 'm_exp_invoice', 'm_exp_invoice:' || b.id, '', b.id, b.ref, b.head || ': sailed ' || public._rks_mng_day(b.sailed_on, p_day) || ', no invoice to the customer', null, 'To invoice', 'red', false, 142, '/freight/' || b.id || '?tab=invoicing'
    from b where b.btype = 'Export' and b.sailed_on < p_day and not exists (select 1 from public.invoices i where i.ff_shipment_id = b.id and i.tenant_id = p_tenant and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null)
  union all
  select 'm_fx', 'm_fx:' || p_day, '', null, 'Exchange rate', 'No USD rate is entered for today', null, 'Today', 'amber', true, 100, '/home' where extract(isodow from p_day) <> 7 and not exists (select 1 from public.fx_rates r where r.tenant_id = p_tenant and r.rate_date = p_day and r.currency = 'USD')
  union all
  select case when public.kl_tenant(p_tenant) then 'mk_mail' else 'm_mail' end, 'm_mail', x.n::text, null, 'Inbox', public._rks_mng_n(x.n, 'mail') || case when x.n = 1 then ' is' else ' are' end || ' not matched to a booking', null, 'To match', 'amber', false, 160, '/inbox' from (select count(*) n from public.rks_mail_inbox m where m.tenant_id = p_tenant and not m.matched and not m.dismissed) x where x.n > 0
  union all
  select 'm_close', 'm_close:' || a.id, '', null, coalesce(a.entity_ref, 'Booking'), coalesce(a.requested_by, 'Staff') || ' asked to close it on ' || public._rks_mng_day(public.rks_ist_date(a.requested_at), p_day), null, 'Your turn', 'red', false, 94, '/approvals' from public.approvals a where a.tenant_id = p_tenant and a.entity_type = 'booking_close' and a.status = 'Pending' and public.rks_ist_date(a.requested_at) < p_day
  union all
  select 'm_soa', 'm_soa:' || m.id, lower(m.status), m.agent_id, coalesce(g.name, 'Agent'), to_char(m.month, 'FMMonth YYYY') || case when lower(m.status) = 'draft' then ': the statement is still a draft' else ': the statement is approved, not marked sent' end, null, 'Statement', 'amber', false, 170,
         case when public.kl_tenant(p_tenant) then '/soa/party/agent/' || m.agent_id else '/soa/' || m.agent_id || '/' || to_char(m.month, 'YYYY-MM') end
    from public.soa_months m join public.agents g on g.id = m.agent_id where m.tenant_id = p_tenant and not coalesce(g.is_test, false) and m.sent_at is null and m.status <> 'Completed'
     and (lower(m.status) = 'draft' and public.rks_ist_date(m.created_at) < p_day - 7 or m.month = (date_trunc('month', p_day) - interval '1 month')::date and extract(day from p_day) > 10)
  union all
  select 'm_soa_none', 'm_soa_none:' || to_char(x.m, 'YYYY-MM'), x.names, null, 'Agent statements', to_char(x.m, 'FMMonth YYYY') || ' is not made for ' || x.names, null, 'Statement', 'amber', false, 171, '/soa'
    from (select z.m, string_agg(distinct g.name, ', ' order by g.name) names from (select (date_trunc('month', p_day) - interval '1 month')::date m) z join public.agents g on g.tenant_id = p_tenant and not coalesce(g.is_test, false)
           where not exists (select 1 from public.soa_months m where m.agent_id = g.id and m.month = z.m) and not exists (select 1 from public.soa_nothing_to_settle t where t.agent_id = g.id and t.month = z.m)
             and exists (select 1 from public.ff_shipments f where f.tenant_id = p_tenant and f.agent_ref = g.id and not f.is_test and f.deleted_at is null and f.parent_id is null
                          and not (coalesce(f.on_hold, false) and coalesce(f.hold_reason, '') ~* 'cancel|re-?use|resued') and date_trunc('month', public.booking_request_date(f.id))::date = z.m) group by 1) x
  union all
  select 'm_kyc', 'm_kyc', x.names, null, 'Staff KYC', x.names || ': not uploaded', null, 'KYC', 'grey', false, 195, case when public.kl_tenant(p_tenant) then '/admin/users' else '/hr' end
    from (select string_agg(p.name, ', ' order by p.name) names from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = p_tenant and m.role = 'staff' and p.name !~* '^test ' and coalesce(p.status, 'active') ~* '^active$'
           and not exists (select 1 from public.employee_kyc e where e.user_id = m.user_id and e.tenant_id = p_tenant and e.status in ('Submitted', 'Approved'))) x where x.names is not null
$f$;
create function public._kl_mng_gaps(p_tenant uuid, p_day date) returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path to 'public' as $f$
  with o as materialized (select x.*, concat_ws(', ', public._rks_mng_n(nullif(x.boxes, 0), 'container'), x.customer) head, '/nvocc/' || x.ref lnk from public._kl_chk_open(p_tenant, p_day) x)
  select 'mk_cro', 'mk_cro:' || o.id, c.d::text, o.id, o.ref, o.head || ': the CRO ended on ' || public._rks_mng_day(c.d, p_day) || ' and no container is picked up on it', 'Issue it again or cancel the booking.', 'CRO ended', 'red', false, 215, o.lnk || '?tab=container'
    from o join lateral (select max(k.valid_until) d from public.cro_documents k where k.booking_id = o.id and k.voided_at is null and k.status = 'Issued' and k.valid_until < p_day
      and not exists (select 1 from public.booking_containers x where x.cro_id = k.id and x.picked_at is not null)) c on c.d is not null
  union all
  select 'mk_msds', 'mk_msds:' || o.id, '', o.id, o.ref, o.head || ': hazardous cargo, no MSDS uploaded', null, 'To upload', 'red', false, 104, o.lnk || '?tab=documents' from o join public.bookings k on k.id = o.id where btrim(coalesce(k.hazmat_status, '')) ~* '^haz' and k.msds_path is null
  union all
  select 'mk_ports', 'mk_ports:' || x.port, x.short::text, null, x.port, x.short || case when x.short = 1 then ' container' else ' containers' end || ' short for the export bookings of the next 14 days', x.av || ' available there, ' || x.need || ' needed.', 'Short', 'amber', false, 225, '/fleet'
    from (select upper(q.p) port, sum(q.need) need, sum(q.av) av, sum(q.need) - sum(q.av) short from (
            select btrim(k.pol) p, greatest(coalesce(nullif(k.container_qty, 0), nullif(substring(coalesce(k.number_of_containers, '') from '\d+'), '')::int, 0) - (select count(*) from public.booking_containers c where c.booking_id = k.id and c.picked_at is not null and coalesce(c.release_reason, '') not in ('swapped', 'unallocated')), 0) need, 0 av
              from public.bookings k where k.tenant_id = p_tenant and k.module = 'nvocc' and k.direction = 'Export' and not coalesce(k.cancelled, false) and not coalesce(k.voided, false) and not coalesce(k.is_test, false) and public.kl_local_date(k.etd) between p_day and p_day + 14 and btrim(coalesce(k.pol, '')) <> ''
            union all select public.kl_box_port(c), 0, 1 from public.containers c where c.tenant_id = p_tenant and public.kl_fleet_group(c.fleet_status) = 'Available') q group by 1) x where x.short > 0
  union all
  select 'mk_agreement', 'mk_agreement:' || a.id, a.valid_to::text, a.agent_id, coalesce(g.name, 'Agent'), 'Agreement for ' || coalesce(nullif(btrim(a.port), ''), 'all ports') || case when a.valid_to = p_day then ' ends today' else ' ends on ' || public._rks_mng_day(a.valid_to, p_day) end, null, case when a.valid_to = p_day then 'Today' else public._rks_mng_n(a.valid_to - p_day, 'day') end,
         case when a.valid_to <= p_day + 7 then 'red' else 'amber' end, false, 185, '/agents/' || a.agent_id || '?tab=agreement' from public.kl_agency_agreements a left join public.agents g on g.id = a.agent_id where a.tenant_id = p_tenant and a.status = 'active' and a.valid_to between p_day and p_day + 30
$f$;
update public.rks_check_rules set who = 'Dhananjay' where dept = 'Sailing and arriving' and who = 'Chitra';
-- Kinetic's agent statements open for Admins only, so the line stands with them
update public.rks_check_rules set dept = 'Rates and approvals', who = 'You', sort = 5043 where code = 'mk_soa';
insert into public.rks_check_rules (code, grp, dept, who, title, fix, source, reports, sort, one_week, active, companies, needs, put_right) values
  ('m_boxes','missing','Containers','Dhananjay','Container details to correct','Correct the container.','public._rks_mng_gaps'::regproc,'{morning}',1050,false,true,'{rks,kinetic}',null,false),
  ('mk_cro','missing','Containers','Dhananjay','CRO ended, no container picked up (NVOCC)','Issue it again or cancel the booking.','public._kl_mng_gaps'::regproc,'{morning}',1051,false,true,'{kinetic}',null,false),
  ('mk_ports','missing','Containers','Dhananjay','Port short of containers (NVOCC)','Move empties to that port.','public._kl_mng_gaps'::regproc,'{morning}',1052,false,true,'{kinetic}',null,false),
  ('m_papers','missing','Documents and delivery orders','Chitra','Sails soon, papers missing','Upload the papers.','public._rks_mng_gaps'::regproc,'{morning}',2050,false,true,'{rks,kinetic}',null,false),
  ('mk_msds','missing','Documents and delivery orders','Chitra','Hazardous cargo without MSDS (NVOCC)','Upload the MSDS.','public._kl_mng_gaps'::regproc,'{morning}',2051,false,true,'{kinetic}',null,false),
  ('m_doc_gone','missing','Documents and delivery orders','Chitra','Document deleted','Upload it again.','public._rks_mng_gaps'::regproc,'{morning}',2060,false,true,'{rks,kinetic}',null,false),
  ('m_out_no_do','missing','Documents and delivery orders','Chitra','Gone out, DO not released','Tick the DO release.','public._rks_mng_gaps'::regproc,'{morning}',2061,false,true,'{rks,kinetic}',null,false),
  ('m_mail','missing','Documents and delivery orders','Chitra','Mails not matched','Match each mail to its booking.','public._rks_mng_gaps'::regproc,'{morning}',2070,false,true,'{rks}',null,false),
  ('m_came','missing','Sailing and arriving','Dhananjay','Did it arrive?','Enter the arrival.','public._rks_mng_gaps'::regproc,'{morning}',3035,false,true,'{rks,kinetic}',null,false),
  ('m_gaps','missing','Sailing and arriving','Dhananjay','Booking details missing','Fill what is missing.','public._rks_mng_gaps'::regproc,'{morning}',3050,false,true,'{rks,kinetic}',null,false),
  ('m_exp_invoice','missing','Accounts','Sudarshan','Sailed export, not invoiced','Make the invoice.','public._rks_mng_gaps'::regproc,'{morning}',4043,false,true,'{rks,kinetic}',null,false),
  ('m_fx','missing','Accounts','Sudarshan','Exchange rate','Enter todays rate.','public._rks_mng_gaps'::regproc,'{morning}',4080,false,true,'{rks,kinetic}',null,false),
  ('m_close','missing','Rates and approvals','You','Close requests','Approve or reject it.','public._rks_mng_gaps'::regproc,'{morning}',5014,false,true,'{rks,kinetic}',null,false),
  ('m_soa','missing','Rates and approvals','You','Agent statement not sent','Finish and send it.','public._rks_mng_gaps'::regproc,'{morning}',5040,false,true,'{rks,kinetic}',null,false),
  ('m_soa_none','missing','Rates and approvals','You','Agent statement not made','Make it.','public._rks_mng_gaps'::regproc,'{morning}',5041,false,true,'{rks}',null,false),
  ('mk_agreement','missing','Rates and approvals','You','Agency agreement ending','Renew it.','public._kl_mng_gaps'::regproc,'{morning}',5042,false,true,'{kinetic}',null,false),
  ('m_kyc','missing','Rates and approvals','You','Staff KYC','Ask them to upload it.','public._rks_mng_gaps'::regproc,'{morning}',5050,false,true,'{rks,kinetic}',null,false),
  ('mk_mail','missing','Rates and approvals','You','Mails not matched','Match each mail to its booking.','public._rks_mng_gaps'::regproc,'{morning}',5060,false,true,'{kinetic}',null,false);

-- ---------- one report per person and day
alter table public.rks_check_reports drop constraint rks_check_reports_tenant_id_kind_for_day_key, add constraint rks_check_reports_one_each unique (tenant_id, kind, for_day, for_user);
CREATE OR REPLACE FUNCTION public._rks_morning_make_for(p_tenant uuid, p_user uuid, p_day date, p_morning boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_user uuid := p_user; v_depts text[] := public._rks_morning_depts(p_tenant, p_user); v_main uuid; v_prev uuid; v_new boolean := false; v_bad text[]; f jsonb; g jsonb; v_past text[];
begin
  select s.recipient into v_main from public.rks_check_settings s where s.tenant_id = p_tenant;
  if v_user is null or v_main is null or v_depts is null then return null; end if; -- 4015: one summary per person, with that person's departments
  perform pg_advisory_xact_lock(hashtext('rks_morning'), hashtext(p_tenant::text)); -- two presses, or the job and a press
  select r.id into v_id from public.rks_check_reports r where r.tenant_id = p_tenant and r.kind = 'morning' and r.for_day = p_day and r.for_user = v_user;
  select r.id into v_prev from public.rks_check_reports r where r.tenant_id = p_tenant and r.kind = 'morning' and r.for_user = v_user and r.for_day < p_day and r.status = 'done' order by r.for_day desc limit 1;
  if v_id is null then
    insert into public.rks_check_reports (tenant_id, for_user, kind, for_day, is_first) values (p_tenant, v_user, 'morning', p_day, v_prev is null) returning id into v_id; v_new := true;
  else
    v_new := not exists (select 1 from public.rks_check_rows where report_id = v_id); -- the first try failed
    update public.rks_check_reports set status = 'done', health = null, made_at = case when p_morning or status = 'failed' then now() else made_at end, opened_at = case when p_morning then null else opened_at end where id = v_id;
    if p_morning then update public.rks_check_rows set done_before = true where report_id = v_id and state = 'fixed'; end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x)), '[]') into f from public._rks_morning_facts(p_tenant, p_day) x join public.rks_check_rules q on q.code = x.rule and q.dept = any (v_depts);
  select coalesce(array_agg(distinct e ->> 'rule'), '{}') into v_bad from jsonb_array_elements(f) e where e ->> 'failed' is not null;

  select coalesce(jsonb_agg(to_jsonb(y)), '[]') into g from (
  select distinct on (x.item_key)
         case when exists (select 1 from public.rks_check_fine n where n.tenant_id = p_tenant and n.for_user = v_user and n.undone_at is null and n.item_key = x.item_key and n.mark = x.mark) then 'fine' else 'open' end state,
         q.code rule, q.grp, q.dept, q.who, q.title, q.fix, (q.sort / 1000) * 1000 + x.rank sort, x.item_key, x.mark, x.item, x.ref, case when x.rule = 'm_approve' and v_user <> v_main then regexp_replace(x.what, '\myou\M', coalesce((select nullif(split_part(p.name, ' ', 1), '') from public.profiles p where p.id = v_main), 'an Admin')) else x.what end what, x.note,
         case when x.rule = 'm_approve' and v_user <> v_main then 'Waiting' else x.tag end tag, x.tone, coalesce(x.is_today, false) is_today, x.link,
         coalesce((select min(p.first_seen) from public.rks_check_rows p where p.report_id = v_prev and p.item_key = x.item_key and p.state <> 'fixed' and not q.one_week), p_day) first_seen
    from jsonb_to_recordset(f) x(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text, failed text) join public.rks_check_rules q on q.code = x.rule
   where x.failed is null order by x.item_key, x.rank) y;

  update public.rks_check_rows w set state = m.state, rule = m.rule, dept = m.dept, who = m.who, title = m.title, fix = m.fix, sort = m.sort, mark = m.mark, item = m.item, ref = m.ref, what = m.what, note = m.note, tag = m.tag, tone = m.tone,
         is_today = m.is_today, link = m.link, done_at = null, done_before = false from jsonb_populate_recordset(null::public.rks_check_rows, g) m where w.report_id = v_id and w.item_key = m.item_key;
  insert into public.rks_check_rows (report_id, tenant_id, for_user, state, rule, grp, dept, who, title, fix, sort, item_key, mark, item, ref, what, note, tag, tone, is_today, link, first_seen)
  select v_id, p_tenant, v_user, m.state, m.rule, m.grp, m.dept, m.who, m.title, m.fix, m.sort, m.item_key, m.mark, m.item, m.ref, m.what, m.note, m.tag, m.tone, m.is_today, m.link, m.first_seen
    from jsonb_populate_recordset(null::public.rks_check_rows, g) m where m.state = 'open' and not exists (select 1 from public.rks_check_rows w where w.report_id = v_id and w.item_key = m.item_key);
  -- open here a moment ago and no longer true: done. A department that could not be checked says nothing, so its lines stay open.
  update public.rks_check_rows w set state = 'fixed', done_at = now() where w.report_id = v_id and w.state = 'open' and w.rule <> all (v_bad) and not exists (select 1 from jsonb_populate_recordset(null::public.rks_check_rows, g) m where m.item_key = w.item_key);
  -- the last summary's open lines that are gone this morning are said once. A line that only fell out of a rule's days (it would still stand on that day) is not done, so it is not called done.
  if v_new and v_prev is not null then
    select coalesce(array_agg(x.item_key) filter (where x.failed is null), '{}') into v_past from public._rks_morning_facts(p_tenant, (select r.for_day from public.rks_check_reports r where r.id = v_prev)) x;
    insert into public.rks_check_rows (report_id, tenant_id, for_user, state, rule, grp, dept, who, title, fix, sort, item_key, mark, item, ref, what, note, tag, tone, is_today, link, first_seen, done_at, done_before)
    select v_id, p_tenant, v_user, case when p.rule = any (v_bad) then 'open' else 'fixed' end, p.rule, p.grp, p.dept, p.who, p.title, p.fix, p.sort, p.item_key, p.mark, p.item, p.ref, p.what, p.note, p.tag, p.tone, false, p.link, p.first_seen,
           case when p.rule = any (v_bad) then null else now() end, p.rule <> all (v_bad)
      from public.rks_check_rows p join public.rks_check_rules q on q.code = p.rule and q.active and 'morning' = any (q.reports) and q.dept = any (v_depts) and not q.one_week
     where p.report_id = v_prev and p.state = 'open' and not exists (select 1 from jsonb_populate_recordset(null::public.rks_check_rows, g) m where m.item_key = p.item_key)
       and (p.rule = any (v_bad) or p.item_key <> all (v_past));
  end if;
  update public.rks_check_reports set checked_at = now(), missing = (select count(*) from public.rks_check_rows where report_id = v_id and state = 'open'), to_correct = 0,
         health = (select 'Could not be checked: ' || string_agg(q.title, ', ' order by q.sort) || '.' from public.rks_check_rules q where q.code = any (v_bad)) where id = v_id;
  return v_id;
end $function$;
insert into public._functions_before (migration, signature, body) select 4015, x, pg_get_functiondef(x::regprocedure) from unnest(array['public._rks_morning_make(uuid,date,boolean)', 'public.rks_morning_summary()']) x;
create or replace function public._rks_morning_make(p_tenant uuid, p_day date, p_morning boolean) returns uuid language sql security definer set search_path to 'public' as $f$
  select public._rks_morning_make_for(p_tenant, (select s.recipient from public.rks_check_settings s where s.tenant_id = p_tenant), p_day, p_morning) $f$;
create or replace function public.rks_morning_summary() returns text language plpgsql security definer set search_path to 'public' as $f$
declare s record; v_now timestamp := now() at time zone 'Asia/Kolkata';
begin
  for s in select c.tenant_id, c.recipient u, 0 n from public.rks_check_settings c where c.morning_on union all select r.tenant_id, r.user_id, 1 from public.rks_morning_readers r join public.rks_check_settings c on c.tenant_id = r.tenant_id and c.morning_on and c.recipient <> r.user_id order by n loop
    if public._rks_morning_depts(s.tenant_id, s.u) is null or exists (select 1 from public.rks_check_reports x where x.tenant_id = s.tenant_id and x.for_user = s.u and x.kind = 'morning' and x.for_day = v_now::date and x.status = 'done' and (x.made_at at time zone 'Asia/Kolkata') >= v_now::date + time '07:50') then continue; end if;
    begin
      perform public._rks_morning_make_for(s.tenant_id, s.u, v_now::date, true);
    exception when others then
      insert into public.rks_check_reports (tenant_id, for_user, kind, for_day, status, health) values (s.tenant_id, s.u, 'morning', v_now::date, 'failed', left(sqlerrm, 300))
        on conflict (tenant_id, kind, for_day, for_user) do nothing; -- one they made themselves earlier stays
    end;
  end loop;
  return 'done';
end $f$;
select pg_temp.swap('public.rks_weekly_check()', 'on conflict (tenant_id, kind, for_day) do', 'on conflict (tenant_id, kind, for_day, for_user) do');
select pg_temp.swap('public.rks_morning_refresh()', 'if auth.uid() is null or not exists (select 1 from public.rks_check_settings s where s.tenant_id = v_t and s.recipient = auth.uid()) then', 'if auth.uid() is null or public._rks_morning_depts(v_t, auth.uid()) is null then');
select pg_temp.swap('public.rks_morning_refresh()', 'public._rks_morning_make(v_t, (now()', 'public._rks_morning_make_for(v_t, auth.uid(), (now()');
select pg_temp.swap('public.rks_check_say_fine(uuid)', 'join public.rks_check_settings s on s.tenant_id = x.tenant_id and s.recipient = x.for_user', 'join public.rks_check_reports s on s.id = x.report_id and (s.kind = ''morning'' and public._rks_morning_depts(x.tenant_id, x.for_user) is not null or exists (select 1 from public.rks_check_settings z where z.tenant_id = x.tenant_id and z.recipient = x.for_user))');

do $g$ declare f text; begin
  foreach f in array array['_rks_morning_depts(uuid,uuid)', '_rks_mng_gaps(uuid,date)', '_kl_mng_gaps(uuid,date)', '_rks_morning_make_for(uuid,uuid,date,boolean)'] loop execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  revoke all on function public.rks_morning_mine() from public, anon; grant execute on function public.rks_morning_mine() to authenticated;
end $g$;
insert into public._functions_before (migration, signature, body) values (4015, '(done)', 'select 1');
notify pgrst, 'reload schema';
