-- A second run stops here and changes nothing; 3653_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3653 and signature = '(done)') then raise exception '3653 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3653 Customer summary at Kinetic with NVOCC (B10), by the switch customer_summary_nvocc: one row per NVOCC booking with its containers and TEU, for the summary of each customer.
--   What he owes comes from rks_customers_owe (3645), the one figure Finance shows, so invoices of the old ERP never stand as unpaid. No amount is in here. TEU counts as Finance counts it.
create or replace function pg_temp.swap(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int; i int; -- pairs: the text as it stands (exactly once), the text in its place
begin
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  for i in 1 .. array_length(p, 1) / 2 loop
    n := (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[2 * i - 1], 80); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  execute d;
end $s$;

create function public.kl_customer_summary_rows() returns table(id uuid, ref text, customer text, shipper text, direction text, pol text, pod text, etd date, eta date, containers integer, teu numeric, unsized integer, closed boolean)
language sql stable security definer set search_path to 'public' as $function$
  select b.id, b.booking_ref::text, coalesce(nullif(trim(b.booking_party_name), ''), '')::text, coalesce(nullif(trim(b.shipper), ''), '')::text, coalesce(b.direction, 'Export')::text, coalesce(trim(b.pol), '')::text, coalesce(trim(b.pod), '')::text,
         public.kl_local_date(b.etd), public.kl_local_date(b.eta), z.n, coalesce(c.t, 0) + (z.n - c.n) * coalesce(k.f, 0), c.u + case when coalesce(k.f, 0) = 0 then z.n - c.n else 0 end,
         exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)
    from public.bookings b
    cross join lateral (select public.ops_teu_factor(coalesce(nullif(b.container_type, ''), b.size_of_container)) f) k
    cross join lateral (select count(*)::int n, sum(public.ops_teu_factor(coalesce(x.size_group, b.container_type))) t, (count(*) filter (where coalesce(public.ops_teu_factor(coalesce(x.size_group, b.container_type)), 0) = 0))::int u from public.booking_containers x
      where x.booking_id = b.id and coalesce(x.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking', 'handed_to_import')) c
    cross join lateral (select greatest(coalesce(b.container_qty, 0), c.n) n) z
   where b.tenant_id = public.auth_tenant_id() and (select public.kl_tenant(public.auth_tenant_id()) and public.feature_on(public.auth_tenant_id(), 'customer_summary_nvocc') and public.is_staff() and public.can_read_nvocc())
     and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) $function$;
revoke all on function public.kl_customer_summary_rows() from public, anon;
grant execute on function public.kl_customer_summary_rows() to authenticated;

insert into public._functions_before (migration, signature, body) values (3653, '(done)', 'select 1');
notify pgrst, 'reload schema';
