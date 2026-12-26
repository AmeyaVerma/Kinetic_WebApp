-- A second run stops here and changes nothing; 3824_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3824 and signature = '(done)') then raise exception '3824 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3824 (26 Dec 2026): the calls of the first Kinetic customer portal are closed. A customer uses the new portal; agents keep every call they use. After 3823. No customer login exists at Kinetic yet.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- the rate per day and its currency are not returned any more, also not to a server job
select pg_temp.swap(3824, 'public.kl_customer_box_clock(uuid)', $a$         (select case when k.size_group like '40%' or k.size_group like '45%' then s.rate_40 else s.rate_20 end
            from public.dnd_tariff_slabs s where z.ok and public._kl_portal_money() and s.tariff_id = k.tariff_id
             and s.from_day <= greatest(1, k.free_days - k.slab_base_days + 1)
             and (s.to_day is null or s.to_day >= greatest(1, k.free_days - k.slab_base_days + 1))
           order by s.from_day desc limit 1),
         (select t.currency from public.dnd_tariffs t where t.id = k.tariff_id)
$a$, $b$         null::numeric, null::text -- 3824: free days only
$b$);
-- the staff and agent box call also gave a customer the free days nobody has checked yet
select pg_temp.swap(3824, 'public.kl_box_clock(uuid)', $a$(public.can_read_nvocc() or public.portal_can_see_booking(p_booking))$a$, $b$(public.can_read_nvocc() or public.portal_can_see_booking(p_booking) and not (public.portal_kind() = 'customer' and public._kl_portal_on(v_t)))$b$); -- 3824
revoke execute on function public.kl_customer_my_bookings(), public.kl_customer_booking(uuid), public.kl_customer_invoices(uuid), public.kl_customer_box_clock(uuid) from public, anon, authenticated;

select pg_temp.swap(3824, 'public.kl_portal_request(text,uuid,jsonb,text)', $a$begin
  perform public.portal_role_require($a$, $b$begin
  if v_kind = 'customer' and public._kl_portal_on(public.auth_tenant_id()) then raise exception 'Use the new portal.' using errcode = 'restrict_violation'; end if; -- 3824
  perform public.portal_role_require($b$);
select pg_temp.swap(3824, 'public.kl_portal_request_booking(jsonb)', $a$begin
  perform public.portal_role_require($a$, $b$begin
  if v_kind = 'customer' and public._kl_portal_on(public.auth_tenant_id()) then raise exception 'Use the form "Ask for a booking".' using errcode = 'restrict_violation'; end if; -- 3824
  perform public.portal_role_require($b$);
-- these two know nothing of voided or test bookings, or of the day the portal began, and give our internal step names
select pg_temp.swap(3824, 'public.portal_my_bookings()', $a$   where public.portal_kind() is not null
$a$, $b$   where public.portal_kind() is not null and not (public.portal_kind() = 'customer' and public._kl_portal_on(public.auth_tenant_id())) -- 3824
$b$);
select pg_temp.swap(3824, 'public.portal_my_milestones()', $a$   where public.portal_kind() is not null
$a$, $b$   where public.portal_kind() is not null and not (public.portal_kind() = 'customer' and public._kl_portal_on(public.auth_tenant_id())) -- 3824
$b$);

-- why a document waits: a Kinetic portal login hears only that it waits, as at RKS since 3802
select pg_temp.swap(3824, 'public.release_blocked_reason(uuid,uuid)', 'public.is_rks_tenant(', 'public._portal_rules_on(');
insert into public._functions_before (migration, signature, body) values (3824, '(done)', 'select 1');
notify pgrst, 'reload schema';
