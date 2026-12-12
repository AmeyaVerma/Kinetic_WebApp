-- 0812 proof: the dry run changes nothing and finds a planted value. Run from supabase/migrations as the owner (psql).
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select m.user_id::text from public.memberships m join public.tenants t on t.id = m.tenant_id where t.name ilike 'RKS%' and m.role = 'admin' order by m.user_id limit 1), 'role', 'authenticated')::text, true),
       set_config('app.allow_incomplete_booking', '1', true), set_config('app.key_change', '1', true);
create temp table p0812_snap on commit drop as select s.id, md5(row(s.*)::text) as h from public.ff_shipments s;
create temp table p0812_party on commit drop as select p.id, md5(row(p.*)::text) as h from public.parties p;
-- a planted booking with spaces, so the list has something to show
insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, port_of_loading, destination, vessel_name, is_test)
select public.auth_tenant_id(), 'Export', 'Sea FCL', '  M6 PROOF 0812 ', 'Nhava Sheva', 'Jebel Ali ', ' MSC ANNA', true;
delete from p0812_snap where id not in (select id from public.ff_shipments);
\i 0812_trim_spaces_dry_run.sql
do $$
declare bad bigint;
begin
  select count(*) into bad from public.ff_shipments s join p0812_snap p on p.id = s.id where md5(row(s.*)::text) <> p.h;
  if bad > 0 then raise exception 'PROOF FAILED: the dry run changed % bookings', bad; end if;
  select count(*) into bad from public.parties s join p0812_party p on p.id = s.id where md5(row(s.*)::text) <> p.h;
  if bad > 0 then raise exception 'PROOF FAILED: the dry run changed % parties', bad; end if;
  if (select count(*) from m6_trim_list where label is not null and old_text in ('[  M6 PROOF 0812 ]', '[Jebel Ali ]', '[ MSC ANNA]')) <> 3 then
    raise exception 'PROOF FAILED: the planted booking should show 3 fields';
  end if;
  if not exists (select 1 from m6_trim_list where new_text = '[M6 PROOF 0812]') then raise exception 'PROOF FAILED: new text not trimmed'; end if;
end $$;
select 'checks passed' as result;
rollback;
