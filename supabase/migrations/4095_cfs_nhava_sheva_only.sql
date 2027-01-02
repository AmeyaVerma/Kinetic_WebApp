-- 4095 (kr/173, January change 12). RKS and Kinetic, freight forwarding.
-- A CFS is chosen only on a booking whose final port is Nhava Sheva (the same test as the job order, 4017), and only when the customer wants it: nothing fills it in.
-- At any other port the CFS is not ours to decide: choosing one is refused, and a booking moved to another port loses it.
-- Taken off the ten bookings siddharth named: RKSF2627000032 and 063 (Hazira), RKSF2627000008, 011, 012, 013, 015 and 020 and KLF2627000001 and 002 (ICD Tumb).
-- After 4094. Undo: 4095_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4095) then raise exception '4095 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4094) then raise exception 'Run 4094 first. Nothing was changed.'; end if;
end $g$;
insert into public._functions_before (migration, signature, body) values (4095, '(done)', 'select 1');

create function public.guard_ff_cfs_port() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if new.cfs_id is null and nullif(btrim(new.cfs_name), '') is null then return new; end if;
  if public._needs_job_order(new.fpod, new.destination) or not public.ff_rules_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' or new.fpod is distinct from old.fpod or new.destination is distinct from old.destination then
    new.cfs_id := null; new.cfs_name := null; -- the booking goes elsewhere: no CFS of ours
  elsif new.cfs_id is distinct from old.cfs_id or new.cfs_name is distinct from old.cfs_name then
    raise exception 'A CFS is chosen only on a Nhava Sheva booking. This one goes to %.', coalesce(nullif(btrim(new.fpod), ''), new.destination) using errcode = 'restrict_violation';
  end if;
  return new;
end $f$;
revoke all on function public.guard_ff_cfs_port() from public, anon, authenticated;
create trigger zz_ff_cfs_port before insert or update of cfs_id, cfs_name, fpod, destination on public.ff_shipments for each row execute function public.guard_ff_cfs_port();

create table public._data_before_4095_cfs as
  select id, ref, cfs_id, cfs_name from public.ff_shipments
   where ref in ('RKSF2627000008', 'RKSF2627000011', 'RKSF2627000012', 'RKSF2627000013', 'RKSF2627000015', 'RKSF2627000020', 'RKSF2627000032', 'RKSF2627000063', 'KLF2627000001', 'KLF2627000002')
     and (cfs_id is not null or cfs_name is not null) and not public._needs_job_order(fpod, destination);
revoke all on public._data_before_4095_cfs from public, anon, authenticated;
alter table public._data_before_4095_cfs enable row level security;
update public.ff_shipments f set cfs_id = null, cfs_name = null from public._data_before_4095_cfs b where b.id = f.id;
notify pgrst, 'reload schema';
