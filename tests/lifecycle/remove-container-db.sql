-- 4018: Chitra, Dhananjay and the Admins remove a container from a freight booking with a reason and put it back; others cannot. Run on a local copy that has 4018; nothing is kept.
\set QUIET 1
begin;
create function pg_temp.act(p uuid, p_ten uuid) returns void language plpgsql as $a$ begin
  update public.profiles set active_tenant_id = p_ten where id = p;
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); perform set_config('request.jwt.claim.sub', p::text, true); end $a$;
-- what the page does, as the person: remove with a reason, lower the number, see it under Removed, put it back
create function pg_temp.tries(p_sql text) returns text language plpgsql as $a$ begin execute p_sql; return 'ok'; exception when others then return sqlerrm; end $a$;
do $t$ declare c record; w record; ff uuid; other uuid; box uuid; n int; m text; rid uuid; begin
  for c in select t.id, left(t.name, 8) nm from tenants t where is_rks_tenant(t.id) or kl_tenant(t.id) loop
    select f.id into ff from ff_shipments f where f.tenant_id = c.id and f.deleted_at is null and f.closed_at is null and f.lc_closed is not true and not ff_booking_locked(f.id)
       and (select count(*) from ff_containers x where x.ff_shipment_id = f.id) = f.number_of_containers::int and f.number_of_containers::int >= 2
       and not exists (select 1 from soa_dd d join ff_containers x on x.id = d.container_id where x.ff_shipment_id = f.id) order by exists (select 1 from invoices i where i.ff_shipment_id = f.id) desc, f.ref desc limit 1;
    if ff is null then raise exception 'FAIL %: no booking to test on', c.nm; end if;
    select id into other from ff_shipments where tenant_id = c.id and id <> ff and deleted_at is null and closed_at is null limit 1;
    for w in select p.id, p.name, p.name ~* '^(chitra|dhananjay|siddharth|ameya)' yes, p.role = 'admin' adm from profiles p where p.name ~* '^(chitra|dhananjay|siddharth|ameya$|sudarshan)' loop
      reset role; perform pg_temp.act(w.id, c.id);
      select id into box from ff_containers where ff_shipment_id = ff order by id limit 1; select count(*) into n from ff_containers where ff_shipment_id = ff;
      set local role authenticated;
      m := pg_temp.tries(format('select hide_record(''container'', %L, ''short'')', box)); if m = 'ok' then raise exception 'FAIL % %: removed without a reason', c.nm, w.name; end if;
      m := pg_temp.tries(format('select hide_record(''container'', %L, ''added twice by mistake'')', box));
      if (m = 'ok') is distinct from w.yes then raise exception 'FAIL % %: %', c.nm, w.name, m; end if;
      if w.yes then
        update ff_shipments set number_of_containers = (n - 1)::text where id = ff;
        if (select number_of_containers from ff_shipments where id = ff) <> (n - 1)::text then raise exception 'FAIL % %: the number did not go down', c.nm, w.name; end if;
        select r.id into rid from removed_records_list(array['container'], ff) r where r.can_put_back and r.reason = 'added twice by mistake'; if rid is null then raise exception 'FAIL % %: not under Removed', c.nm, w.name; end if;
        perform put_back_record(rid); reset role;
        if (select count(*) from ff_containers where ff_shipment_id = ff) <> n or not exists (select 1 from ff_containers where id = box) or (select number_of_containers from ff_shipments where id = ff) <> n::text then raise exception 'FAIL % %: put back', c.nm, w.name; end if;
        set local role authenticated;
      end if;
      m := pg_temp.tries(format('delete from ff_containers where id = %L', box)); if m = 'ok' and w.yes then raise exception 'FAIL % %: deleted without a reason', c.nm, w.name; end if;
      if not w.adm then
        m := pg_temp.tries(format('do $q$ declare k int; begin update ff_containers set ff_shipment_id = %L where id = %L; get diagnostics k = row_count; if k = 0 then raise exception ''none''; end if; end $q$', other, box));
        if m = 'ok' then raise exception 'FAIL % %: moved to another booking', c.nm, w.name; end if;
        if w.yes and m not like 'Only an Admin can move%' then raise exception 'FAIL % %: %', c.nm, w.name, m; end if;
      end if;
      reset role;
      if not exists (select 1 from ff_containers where id = box and ff_shipment_id = ff) then raise exception 'FAIL % %: the container is gone', c.nm, w.name; end if;
      raise notice 'ok  % %: %', c.nm, w.name, case when w.yes then 'removes with a reason, puts back' else 'cannot remove' end;
    end loop;
    -- a closed booking stays shut for staff
    set local session_replication_role = replica; update ff_shipments set lc_closed = true, closed_at = now() where id = ff; set local session_replication_role = origin;
    if ff_booking_locked(ff) then
      perform pg_temp.act('0137b53c-1264-43df-82ca-938a564fc977', c.id); set local role authenticated;
      m := pg_temp.tries(format('select hide_record(''container'', %L, ''added twice by mistake'')', box)); reset role;
      if m not like 'This booking is closed%' then raise exception 'FAIL % closed: %', c.nm, m; end if; raise notice 'ok  % closed booking refuses', c.nm;
    end if;
  end loop;
end $t$;
rollback;
