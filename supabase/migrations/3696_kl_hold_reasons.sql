-- A second run stops here and changes nothing; 3696_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3696 and signature = '(done)') then raise exception '3696 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3696 (C11): an NVOCC hold with the pick list of reasons, "Cancelled by customer" among them (switch hold_reasons). With that one the person may say yes to three things, each by itself: release the
-- containers that have not left the depot, void the pickup orders (CRO) nobody used, cancel the draft House BLs. A container that is out, a CRO in use and an issued BL are never touched, and the
-- answer says so. Only an Admin takes such a booking off hold; staff can send the resume request, as elsewhere. All of it in one step, or nothing.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3696: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3696, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
create or replace function public.kl_hold_booking(p_booking uuid, p_reason text, p_note text default null, p_boxes boolean default false, p_cro boolean default false, p_bl boolean default false) returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_why text := btrim(coalesce(p_reason, '')) || coalesce(': ' || nullif(btrim(p_note), ''), ''); v_gone boolean := btrim(coalesce(p_reason, '')) = 'Cancelled by customer'; r record; n_box int := 0; n_cro int := 0; n_bl int := 0; left_box int := 0; left_cro int := 0; left_bl int := 0;
begin
  if v_t is null or not public.kl_tenant(v_t) or not public.feature_on(v_t, 'hold_reasons') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t and b.module = 'nvocc') then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if v_gone and (p_boxes or p_cro or p_bl) then
    perform public.kl_booking_for_boxes(p_booking); -- the right to work on its containers, and not on hold already
    if p_boxes then for r in select id, picked_at from public.booking_containers where booking_id = p_booking and tenant_id = v_t and released_at is null loop
      if r.picked_at is null then perform public.kl_unallocate_box(r.id); n_box := n_box + 1; else left_box := left_box + 1; end if; end loop; end if;
    if p_cro then for r in select c.id, exists (select 1 from public.booking_containers x where x.cro_id = c.id and x.picked_at is not null and x.released_at is null) used from public.cro_documents c where c.booking_id = p_booking and c.tenant_id = v_t and c.voided_at is null loop
      if r.used then left_cro := left_cro + 1; else perform public.kl_void_cro(r.id, 'Cancelled by customer'); n_cro := n_cro + 1; end if; end loop; end if;
    if p_bl then
      if not public.can_write_documents() then raise exception 'You have not been given permission to cancel a BL.' using errcode = 'insufficient_privilege'; end if;
      select count(*) into left_bl from public.bls l where l.booking_id = p_booking and l.tenant_id = v_t and l.role = 'House' and l.status not in ('Draft', 'Cancelled');
      update public.bls set status = 'Cancelled', cancelled_at = now(), cancel_reason = 'Cancelled by customer' where booking_id = p_booking and tenant_id = v_t and role = 'House' and status = 'Draft' and issued_at is null;
      get diagnostics n_bl = row_count;
      -- a cancelled draft no longer waits for an Admin's yes
      perform set_config('app.kl_bl_gone', '1', true);
      update public.approvals a set status = 'Rejected', reject_reason = 'Not needed: the customer cancelled the booking.', decided_by = (select p.name from public.profiles p where p.id = auth.uid()), decided_at = now()
        from public.bls l where a.entity_type = 'bl_draft_to_real' and a.status = 'Pending' and a.tenant_id = v_t and l.id = public.try_uuid(a.entity_id) and l.booking_id = p_booking and l.status = 'Cancelled';
      perform set_config('app.kl_bl_gone', '', true);
    end if;
  end if;
  perform public.nvocc_set_hold(p_booking, v_why);
  return jsonb_build_object('boxes', n_box, 'cro', n_cro, 'bl', n_bl, 'boxes_out', left_box, 'cro_used', left_cro, 'bl_issued', left_bl);
end $function$;
revoke all on function public.kl_hold_booking(uuid, text, text, boolean, boolean, boolean) from public, anon; grant execute on function public.kl_hold_booking(uuid, text, text, boolean, boolean, boolean) to authenticated;

select pg_temp.swap('public.guard_approval_decision()', $a$    if auth.uid() is null then return new; end if;$a$, $b$    if auth.uid() is null or new.entity_type = 'bl_draft_to_real' and new.status = 'Rejected' and coalesce(current_setting('app.kl_bl_gone', true), '') = '1' then return new; end if; -- 3696: set only inside kl_hold_booking$b$);
select pg_temp.swap('public.bk_k6_rules()', $a$        if public.kl_tenant(new.tenant_id) and public.can_write_nvocc() then$a$, $b$        if old.hold_reason ilike 'Cancelled by customer%' and public.kl_tenant(new.tenant_id) and public.feature_on(new.tenant_id, 'hold_reasons') then -- 3696
          raise exception 'The customer cancelled this booking. Only an Admin can take it off hold.' using errcode = 'insufficient_privilege';
        elsif public.kl_tenant(new.tenant_id) and public.can_write_nvocc() then$b$);
select pg_temp.swap('public.bk_k6_rules()', $a$  if tg_op = 'INSERT' or new.direction is distinct from old.direction$a$, $b$  if tg_op = 'UPDATE' and new.workflow_status = 'Hold' and old.workflow_status = 'Hold' and old.hold_reason ilike 'Cancelled by customer%' and new.hold_reason is distinct from old.hold_reason and auth.uid() is not null and not public.is_admin()
     and public.kl_tenant(new.tenant_id) and public.feature_on(new.tenant_id, 'hold_reasons') then raise exception 'The customer cancelled this booking. Only an Admin can change the reason.' using errcode = 'insufficient_privilege'; end if;
  if tg_op = 'INSERT' or new.direction is distinct from old.direction$b$);
select pg_temp.swap('public.nvocc_request_resume(uuid,text)', $a$if public.kl_tenant(b.tenant_id) and public.can_write_nvocc() then$a$, $b$if public.kl_tenant(b.tenant_id) and public.can_write_nvocc() and not (coalesce(b.hold_reason, '') ilike 'Cancelled by customer%' and public.feature_on(b.tenant_id, 'hold_reasons') and not public.is_admin()) then$b$);

insert into public._functions_before (migration, signature, body) values (3696, '(done)', 'select 1');
notify pgrst, 'reload schema';
