-- A second run stops here and changes nothing; 3919_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3919 and signature = '(done)') then raise exception '3919 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3919 (Sandesh sir, 30 Dec 2026, "all containers need to seen in CFS out section"): what every box in the CFS still needs before CFS OUT, in one answer.
-- The rule itself stays where it is (_cfs_out_missing), so the list, the job order view and the gate cannot say different things.
-- Reads only. Nothing that is there is changed.
create function public.cfs_out_check_all(p_out date default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id();
begin
  if not (public.cfs_ok(t, 'cfs.out.view') or public.cfs_ok(t, 'cfs.jo.view')) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return (select coalesce(jsonb_object_agg(c.id, to_jsonb(public._cfs_out_missing(c, coalesce(p_out, (now() at time zone 'Asia/Kolkata')::date)))), '{}')
    from public.cfs_containers c join public.cfs_job_orders j on j.id = c.job_order_id
   where c.tenant_id = t and c.cfs_in_date is not null and c.cfs_out_date is null and j.cancelled_at is null);
end $f$;
revoke all on function public.cfs_out_check_all(date) from public, anon, authenticated; grant execute on function public.cfs_out_check_all(date) to authenticated;
insert into public._functions_before (migration, signature, body) values (3919, '(done)', '');
notify pgrst, 'reload schema';
