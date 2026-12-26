-- A second run stops here and changes nothing; 3754_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3754 and signature = '(done)') then raise exception '3754 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3754 (last check, 26 Dec): the pages give one answer about a booking.
--  1. Stage: "BL released" (and "BL approved") only when every House BL of the booking is. One of two was enough.
--  2. Cross trade: the cargo does not pass Indian customs, so no shipping bill and no LEO is asked for before the Tax Invoice.
--  3. The top of the booking also says: it is a cross trade; a BL was sent back; the VGM of every container is declared and the CRO covers every container (of each size the newest open CRO counts, as when containers are allocated), so those Lifecycle steps are done.
--  4. My work knows the day the ship sailed.
--  5. A CRO that names a depot puts it on the booking when the booking has none, instead of being refused for it.
--  6. Home, "NVOCC bookings by step": a running booking stays on the list however old it is. Those that sailed over 120 days ago were left out without a word.
--  7. booking_issue_problem answers only about bookings of the person's own company.
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

select pg_temp.swaps(3754, 'public._kl_stages(uuid,uuid[])',
  $a$bool_or(l.status = 'Released' or l.lifecycle = 'Released' or l.status = 'Issued' and$a$, $b$bool_and(l.status = 'Released' or coalesce(l.lifecycle, '') = 'Released' or l.status = 'Issued' and$b$,
  $a$bool_or(l.lifecycle in ('Approved', 'Released')) approved$a$, $b$bool_and(coalesce(l.lifecycle, '') in ('Approved', 'Released')) approved$b$);
select pg_temp.swaps(3754, 'public._kl_docs_missing(uuid,uuid)',
  $a$else '{}'::text[] end;
  foreach$a$, $b$else '{}'::text[] end;
  if b.cross_trade then v_items := array_remove(array_remove(v_items, 'SHIPPING_BILL'), 'LEO'); end if; -- 3754
  foreach$b$);
select pg_temp.swaps(3754, 'public.kl_booking_glance(uuid)',
  $a$jsonb_build_object('import', b.direction = 'Import',$a$, $b$jsonb_build_object('import', b.direction = 'Import', 'cross', coalesce(b.cross_trade, false),$b$,
  $a$                'back', exists (select 1 from public.kl_bl_surrenders r$a$, $b$                'refused', coalesce((select a.status = 'Rejected' from public.approvals a where a.entity_type = 'bl_draft_to_real' and a.entity_id = l.id::text and a.tenant_id = v_t order by a.requested_at desc limit 1), false),
                'back', exists (select 1 from public.kl_bl_surrenders r$b$,
  $a$        union all select 'lc_rates_set'$a$, $b$        union all select 'lc_vgm', to_jsonb(max(public.kl_local_date(g.declared_at))) from public.booking_containers x left join public.containers y on y.id = x.container_id
            left join public.booking_vgm g on g.booking_id = x.booking_id and upper(regexp_replace(g.container_no, '[^A-Za-z0-9]', '', 'g')) = y.container_no where x.booking_id = p_booking and x.released_at is null and b.direction <> 'Import' having count(*) > 0 and bool_and(coalesce(x.vgm_kg, 0) > 0)
        union all select 'cro_issued', to_jsonb(max(public.kl_local_date(o.issued_at))) from (select distinct on (n.size_group) n.issued_at, n.qty from public.cro_documents n where n.booking_id = p_booking and n.status = 'Issued' and n.voided_at is null order by n.size_group, n.version desc, n.issued_at desc) o having sum(o.qty) >= greatest(b.container_qty, 1)
        union all select 'lc_rates_set'$b$);
select pg_temp.swaps(3754, 'public.kl_my_work()',
  's.ask, s.boxes nb from', $b$s.ask, s.boxes nb, s.steps -> 3 ->> 'on' sailed_on from$b$,
  $a$'stage', b.stage_no,$a$, $b$'stage', b.stage_no, 'sailed', b.sailed_on,$b$);
select pg_temp.swaps(3754, 'public.kl_issue_cro(uuid,text,integer,uuid,date,text,integer)',
  $a$  if p_free_days not between$a$, $b$  if b.depot_id is null and p_depot is not null then update public.bookings set depot_id = p_depot where id = b.id; end if; -- 3754
  if p_free_days not between$b$);
select pg_temp.swaps(3754, 'public.kl_home_steps()',
  $a$
       and (b.etd is null or b.etd > now() - interval '120 days')$a$, $b$
       and not exists (select 1 from public.booking_milestones z where z.booking_id = b.id and z.key = 'lc_close' and z.completed_at is not null)$b$);
select pg_temp.swaps(3754, 'public.booking_issue_problem(uuid,text)',
  'from public.bookings where id = p_booking;', 'from public.bookings where id = p_booking and (auth.uid() is null or tenant_id = public.auth_tenant_id());');

insert into public._functions_before (migration, signature, body) values (3754, '(done)', 'select 1');
notify pgrst, 'reload schema';
