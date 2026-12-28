-- Seals per depot (4012) on a throwaway copy. Everything rolls back.   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/seals-db.sql
\set QUIET on
begin;
create function pg_temp.act(p_who uuid, p_ten uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true);
  update public.profiles set active_tenant_id = p_ten where id = p_who;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.db() returns void language sql as $$ select set_config('role', 'postgres', true) $$;
create function pg_temp.eq(p_what text, a text, b text) returns void language plpgsql as $$ begin
  if a is distinct from b then raise exception 'FAILED %: got %, expected %', p_what, a, b; end if; raise notice 'ok   %', p_what; end $$;
create function pg_temp.no(p_what text, p_sql text, p_like text) returns void language plpgsql as $$ begin
  begin execute p_sql; exception when others then
    if sqlerrm ilike p_like then raise notice 'ok   %', p_what; return; end if;
    raise exception 'FAILED %: refused with "%"', p_what, sqlerrm; end;
  raise exception 'FAILED %: was allowed', p_what; end $$;
grant execute on all functions in schema pg_temp to authenticated;
do $t$
declare
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kin constant uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud constant uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  d1 uuid; d2 uuid; bk uuid; ref text; c record; i int := 0; t date := (now() at time zone 'Asia/Kolkata')::date; v_ev uuid; n0 int; j jsonb; ins text; ev text;
begin
  select id into d1 from public.empty_depots where tenant_id = kin and merged_into is null and coalesce(status, '') <> 'Inactive' order by name limit 1;
  select id into d2 from public.empty_depots where tenant_id = kin and merged_into is null and coalesce(status, '') <> 'Inactive' and id <> d1 order by name limit 1;
  select id, booking_ref into bk, ref from public.bookings where tenant_id = kin and direction = 'Export' and module = 'nvocc' and coalesce(hazmat_status, '') <> 'Haz' and not coalesce(cancelled, false) and coalesce(cargo_class, '') not in ('Reefer', 'Oversize') order by created_at limit 1;
  set constraints all immediate; delete from public.notifications where type = 'seals_low';
  perform set_config('session_replication_role', 'replica', true); update public.bookings set depot_id = d1 where id = bk; perform set_config('session_replication_role', 'origin', true);
  ins := format('insert into public.cro_documents (tenant_id, booking_id, status, issued_at, qty, depot_id, size_group) values (%L, %L, ''Issued'', now(), 1, %%L, ''20GP'')', kin, bk);
  -- nobody counted: not blocked
  perform pg_temp.eq('a depot not counted yet is not blocked', coalesce(public._kl_seal_problem(kin, d1), 'free'), 'free');
  perform pg_temp.act(sid, kin);
  perform pg_temp.no('add before the first count', format('select public.kl_seal_save(%L, ''add'', 5, %L)', d1, t), 'Type the number%');
  perform pg_temp.eq('first count', public.kl_seal_save(d1, 'count', 12, null)::text, '12');
  perform pg_temp.db(); perform pg_temp.eq('12 seals: nobody is told', (select count(*)::text from public.notifications where type = 'seals_low'), '0');
  -- three containers leave the depot after the count
  for c in select x.id from public.containers x where x.tenant_id = kin order by x.container_no limit 3 loop
    perform set_config('session_replication_role', 'replica', true);
    insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, depot_id, created_at) values (kin, c.id, 'gate_out_depot', now(), bk, d1, clock_timestamp()) returning id into v_ev;
    perform set_config('session_replication_role', 'origin', true);
    update public.container_events set note = 'test' where id = v_ev; -- runs the check, as a real release does
    i := i + 1; end loop;
  perform pg_temp.eq('12 less 3 released', (select seals::text from public._kl_seals(kin) where depot_id = d1), '9');
  select count(distinct user_id) into n0 from public.notifications where type = 'seals_low';
  perform pg_temp.eq('told at 10 and again at 9', (select string_agg(distinct split_part(title, ' ', 1), ',' order by split_part(title, ' ', 1)) from public.notifications where type = 'seals_low') || ' ' || (n0 >= 2), '10,9 true');
  perform pg_temp.eq('no message twice for the same number', (select max(q.n)::text from (select count(*) n from public.notifications where type = 'seals_low' group by user_id, title) q), '1');
  -- an old release typed late is not taken off; a gate-out taken back gives its seal back
  perform set_config('session_replication_role', 'replica', true);
  insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, depot_id) select kin, x.id, 'gate_out_depot', now() - interval '5 days', bk, d1 from public.containers x where x.tenant_id = kin order by x.container_no desc limit 1;
  perform pg_temp.eq('a release from before the count', (select seals::text from public._kl_seals(kin) where depot_id = d1), '9');
  update public.container_events set cancelled_at = now() where id = v_ev;
  perform pg_temp.eq('a gate-out taken back', (select seals::text from public._kl_seals(kin) where depot_id = d1), '10');
  -- a typed pick-up date with no gate-out behind it counts once
  insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at, created_at) values (kin, bk, 'gate_out', 'TSTU1234567', now(), clock_timestamp());
  insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at, created_at) select kin, bk, 'gate_out', x.container_no, now(), clock_timestamp() from public.containers x where x.tenant_id = kin order by x.container_no limit 1;
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.eq('typed date counts, never twice with its gate-out', (select seals::text from public._kl_seals(kin) where depot_id = d1), '9');
  -- Fleet has the container at another depot: the seal still comes off the CRO's, else the booking's
  perform pg_temp.eq('no CRO: the booking''s depot, not Fleet''s', public._kl_seal_depot(bk, d2)::text, d1::text);
  perform set_config('session_replication_role', 'replica', true); execute format(ins, d2); perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.eq('the CRO''s depot first', public._kl_seal_depot(bk, d1)::text, d2::text);
  perform set_config('session_replication_role', 'replica', true); delete from public.cro_documents where booking_id = bk; perform set_config('session_replication_role', 'origin', true);
  -- seals sent
  perform pg_temp.act(sid, kin);
  perform pg_temp.no('sent in the future', format('select public.kl_seal_save(%L, ''add'', 5, %L)', d1, t + 1), '%future%'); perform pg_temp.no('no date sent', format('select public.kl_seal_save(%L, ''add'', 5, null)', d1), 'Type the date%');
  perform pg_temp.eq('50 sent two days ago', public.kl_seal_save(d1, 'add', 50, t - 2)::text, '59');
  perform pg_temp.no('counting again needs the reason', format('select public.kl_seal_save(%L, ''count'', 0, null)', d1), 'Write why%');
  perform pg_temp.eq('counted again: 0', public.kl_seal_save(d1, 'count', 0, null, 'Box of seals lost')::text, '0');
  -- the CRO
  perform pg_temp.no('issue CRO from the screen', format('select public.kl_issue_cro(%L, ''20GP'', 1, %L, %L)', bk, d1, t + 5), 'No seals of ours at%');
  perform pg_temp.db();
  perform pg_temp.no('CRO of a depot without seals', format(ins, d1), 'No seals of ours at%');
  perform pg_temp.no('typed CRO date', format('insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at) values (%L, %L, ''cro_issued'', ''TSTU1234567'', now())', kin, bk), 'No seals of ours at%');
  perform pg_temp.eq('another depot is free', coalesce(public._kl_seal_problem(kin, d2), 'free'), 'free');
  perform pg_temp.act(sid, kin);
  perform pg_temp.eq('list and history', (select z ->> 'seals' from jsonb_array_elements(public.kl_seals() -> 'depots') z where z ->> 'id' = d1::text) || ' ' || (select count(*) from jsonb_array_elements(public.kl_seal_history(d1)) z where z ->> 'kind' <> 'out'), '0 3');
  perform pg_temp.db(); delete from public.notifications where type = 'seals_low';
  n0 := public.kl_seal_remind();
  perform pg_temp.eq('every morning', (n0 >= 2)::text || ' ' || (select min(title) from public.notifications where type = 'seals_low'), 'true 1 depot has 10 seals or fewer');
  perform pg_temp.act(sid, kin); perform public.kl_seal_save(d1, 'add', 1, t); perform pg_temp.db();
  perform pg_temp.eq('one seal: the CRO may go again', coalesce(public._kl_seal_problem(kin, d1), 'free'), 'free');
  -- kept for good, and the rights
  perform pg_temp.no('an entry is not changed', 'update public.kl_seal_entries set qty = 5', 'Seal entries are kept%');
  perform pg_temp.act(sud, kin); perform pg_temp.no('no direct read', 'select * from public.kl_seal_entries', 'permission denied%');
  if not public.can_write_mnr() then perform pg_temp.no('staff without M&R cannot change', format('select public.kl_seal_save(%L, ''add'', 5, %L)', d1, t), 'Only M&R%'); end if;
  perform pg_temp.act(sid, rks); perform pg_temp.no('RKS has no seals', 'select public.kl_seals()', 'Seals are kept for Kinetic only%');
end $t$;
rollback;
