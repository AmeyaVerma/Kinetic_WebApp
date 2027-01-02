-- Takes back 4095: a CFS can be chosen at every port again, and the bookings it was taken off get theirs back unless one was entered since.
set local lock_timeout = '5s';
do $g$ begin
  if not exists (select 1 from public._functions_before where migration = 4095) then raise exception '4095 is not on this database. Nothing was changed.'; end if;
end $g$;
drop trigger zz_ff_cfs_port on public.ff_shipments;
drop function public.guard_ff_cfs_port();
update public.ff_shipments f set cfs_id = b.cfs_id, cfs_name = b.cfs_name from public._data_before_4095_cfs b where b.id = f.id and f.cfs_id is null and f.cfs_name is null;
drop table public._data_before_4095_cfs;
delete from public._functions_before where migration = 4095;
notify pgrst, 'reload schema';
