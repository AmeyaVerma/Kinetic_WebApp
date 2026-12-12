-- 0805 proof: run from supabase/migrations as the owner (psql), after 0800, 0803 and 0804. Applies 0805 in a transaction, checks, rolls back.
begin;
do $$
declare t uuid; a uuid;
begin
  select tn.id into t from public.tenants tn where public.is_rks_tenant(tn.id) order by tn.created_at limit 1;
  select m.user_id into a from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = t and m.role = 'admin' and p.status = 'Active' order by m.created_at limit 1;
  if a is null then raise exception 'PROOF needs an active RKS admin'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.profiles set active_tenant_id = t where id = a;
end $$;

create temp table p0805_before on commit drop as select w.rule, w.ff_id, w.message from public.rks_warnings() w;

\i 0805_ready_to_invoice.sql

create temp table p0805_after on commit drop as select w.rule, w.ff_id, w.message from public.rks_warnings() w;
select 'after' as at, rule, count(*) from p0805_after group by rule order by rule;

do $$
declare bad bigint; f uuid; r record;
begin
  -- every other rule unchanged
  select count(*) into bad from (
    (select rule, ff_id, message from p0805_before except all select rule, ff_id, message from p0805_after where rule <> 'not_ready_to_invoice')
    union all
    (select rule, ff_id, message from p0805_after where rule <> 'not_ready_to_invoice' except all select rule, ff_id, message from p0805_before)) d;
  if bad > 0 then raise exception 'PROOF FAILED: % lines of other rules changed', bad; end if;
  -- the check agrees with its parts, and lists something whenever it is not ready
  select count(*) into bad from public.ff_shipments_read() s cross join lateral public.rks_ready_to_invoice(s.id) x
   where x.ready <> (x.containers_ok and x.agent_ok and x.rates_ok) or (not x.ready and cardinality(x.missing) = 0) or (x.ready and cardinality(x.missing) > 0);
  if bad > 0 then raise exception 'PROOF FAILED: % bookings where ready and its parts disagree', bad; end if;
  -- the warning only on bookings that have sailed or later, are not ready and have no invoice
  select count(*) into bad from p0805_after w cross join lateral public.rks_booking_stage(w.ff_id) s cross join lateral public.rks_ready_to_invoice(w.ff_id) x
   where w.rule = 'not_ready_to_invoice' and (s.stage_no < 1 or x.ready or exists (select 1 from public.invoices i where i.ff_shipment_id = w.ff_id and i.deleted_at is null));
  if bad > 0 then raise exception 'PROOF FAILED: % warnings that should not be there', bad; end if;
  -- no amount ever comes back: the result has only yes/no columns and the missing words
  if exists (select 1 from information_schema.parameters p where p.specific_name like 'rks_ready_to_invoice%' and p.parameter_mode = 'OUT'
              and p.parameter_name not in ('ready', 'containers_ok', 'agent_ok', 'rates_ok', 'missing')) then raise exception 'PROOF FAILED: extra columns'; end if;
  -- filling the agent rates of one booking makes "agent rates" drop out of its missing list
  select s.id into f from public.ff_shipments_read() s cross join lateral public.rks_ready_to_invoice(s.id) x where not x.rates_ok and exists (select 1 from public.rks_booking_box_types(s.id)) limit 1;
  if f is not null then
    insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate)
    select public.auth_tenant_id(), f, x.size_type, 'USD', 1, 1 from public.rks_booking_box_types(f) x
    on conflict (ff_shipment_id, container_type) do update set sell_rate = 1, buy_rate = 1;
    select * into r from public.rks_ready_to_invoice(f);
    if not r.rates_ok or 'agent rates' = any (r.missing) then raise exception 'PROOF FAILED: rates filled but still missing'; end if;
  else
    raise notice 'no booking without agent rates; fill check skipped';
  end if;
  -- signed out: no answer
  perform set_config('request.jwt.claims', '', true);
  if exists (select 1 from public.ff_shipments s cross join lateral public.rks_ready_to_invoice(s.id) x) then raise exception 'PROOF FAILED: signed-out caller gets an answer'; end if;
end $$;

select f.ref, x.* from public.ff_shipments f cross join lateral public.rks_ready_to_invoice(f.id) x limit 0; -- column list
select w.rule, w.message from p0805_after w where w.rule = 'not_ready_to_invoice';
select 'checks passed' as result;
rollback;
