-- 0809 proof: History names the user on unticks. Run from supabase/migrations as the owner (psql).
-- Makes a test booking with two ticks, unticks one by hand and one through the container-date auto untick,
-- before and after 0809, then rolls everything back.
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select m.user_id::text from public.memberships m join public.tenants t on t.id = m.tenant_id
         where t.name ilike 'RKS%' order by (m.role = 'admin') desc limit 1), 'role', 'authenticated')::text, true),
       set_config('app.allow_incomplete_booking', '1', true), set_config('app.lifecycle_apply', '1', true);
create temp table p0809 (round text, kind text, who text, after_text text, by_id uuid) on commit drop;
create temp table p0809_b (id uuid) on commit drop;
create or replace function pg_temp.p0809_round(p_round text) returns void language plpgsql as $$
declare v_t uuid := public.auth_tenant_id(); v_ff uuid; v_s1 uuid; v_s2 uuid; v_c2 text;
begin
  insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, port_of_loading, destination, is_test)
  values (v_t, 'Import', 'Sea FCL', 'M6 PROOF 0809', 'Gemlik', 'Nhava Sheva', false) returning id into v_ff;
  insert into p0809_b values (v_ff);
  select s.id into v_s1 from public.lifecycle_steps s where s.tenant_id = v_t and s.direction = 'Import' and s.active and s.mode = 'Sea FCL' order by s.seq offset 1 limit 1;
  select s.id, s.code into v_s2, v_c2 from public.lifecycle_steps s where s.tenant_id = v_t and s.direction = 'Import' and s.active and s.mode = 'Sea FCL' and s.code is not null order by s.seq offset 2 limit 1;
  if v_s1 is null or v_s2 is null then raise exception 'PROOF SETUP: no import lifecycle steps for this company'; end if;
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, ticked_by_name)
  select v_t, v_ff, s.id, s.name, s.direction, current_date - 1, case when s.id = v_s2 then 'Container dates' else 'Proof user' end
    from public.lifecycle_steps s where s.id in (v_s1, v_s2);
  -- hand untick, the way a direct update would (no unticked_by given)
  update public.ff_lifecycle_ticks set unticked_at = now() where ff_shipment_id = v_ff and step_id = v_s1;
  -- automatic untick from container dates
  perform public.ff_auto_untick(v_ff, v_c2, 'Container dates', 'A container date was removed');
  insert into p0809 (round, kind, who, after_text)
  select p_round, h.kind, h.who, h.after from public.rks_booking_history_detail(v_ff) h where h.after like 'Unticked%';
  insert into p0809 (round, kind, who)
  select p_round, 'stored ids', count(*) filter (where t.unticked_by is not null)::text from public.ff_lifecycle_ticks t where t.ff_shipment_id = v_ff and t.unticked_at is not null;
end $$;
select pg_temp.p0809_round('before');
\i 0809_history_untick_who.sql
select pg_temp.p0809_round('after');
select round, kind, who, after_text from p0809 order by round desc, kind, who;
do $$
begin
  if (select count(*) from p0809 where round = 'before' and kind = 'Lifecycle' and who = 'Someone') <> 2 then raise exception 'PROOF SETUP: before should show Someone twice'; end if;
  if exists (select 1 from p0809 where round = 'after' and kind = 'Lifecycle' and who = 'Someone') then raise exception 'PROOF FAILED: an untick still shows Someone'; end if;
  if (select who from p0809 where round = 'after' and kind = 'stored ids') <> '2' then raise exception 'PROOF FAILED: both unticks should store the user'; end if;
  if not exists (select 1 from p0809 where round = 'after' and who like '% · Container dates' and after_text = 'Unticked: A container date was removed') then
    raise exception 'PROOF FAILED: the automatic untick should name the user, the source and the reason'; end if;
end $$;
select 'checks passed' as result;
rollback;
