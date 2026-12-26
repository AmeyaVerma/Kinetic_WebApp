-- A second run stops here and changes nothing; 3502_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3502 and signature = '(done)') then raise exception '3502 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* Kinetic BL maker (kbl): what the new screen reads and writes. Kinetic only.
   kl_bl_save: keeps what is typed on one BL, box by box. Two people can work on the same BL: a box somebody else changed in the meantime is not written over but handed back.
   kl_bl_checks: what still holds each BL of a booking, in one call: on board date, charges (package krel's rule), MTO papers, the booking's own gaps, and the Admin's approval.
   booking_stamp changes when anything the BL takes from the booking changes, so an open screen knows to read it again. */
create or replace function public.kl_bl_save(p_bl uuid, p_patch jsonb, p_base jsonb default '{}') returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l public.bls%rowtype; k text; v jsonb; b jsonb; cur jsonb; e jsonb; w jsonb; v_me text; v_conf jsonb := '[]'; v_new jsonb; r jsonb;
begin
  if not public.can_write_documents() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.bls where id = p_bl and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(l.tenant_id) then raise exception 'That BL does not exist.' using errcode = 'no_data_found'; end if;
  if l.status <> 'Draft' then raise exception 'BL % is %, so it no longer changes. Use an amendment.', l.bl_number, lower(l.status) using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'Nothing to save.'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  e := coalesce(l.current_fields -> 'bl_edits', '{}'); w := coalesce(l.current_fields -> 'bl_edits_by', '{}');
  for k, v in select * from jsonb_each(p_patch) loop
    if k not in ('consignor', 'consignee', 'notifyAddress', 'description', 'boxes', 'vesselVoyage', 'portOfLoading', 'portOfDischarge', 'shippedOnBoard', 'grossWeight', 'netWeight', 'portOfReceipt', 'finalPort', 'preCarriage', 'transhipment', 'deliveryAgent', 'measurement') then
      raise exception 'This box cannot be typed on a BL: %', k; end if;
    v := nullif(v, 'null'); b := nullif(p_base -> k, 'null'); cur := e -> k;
    if v is not null then
      if k = 'boxes' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 500 then raise exception 'The container list could not be read.'; end if;
        for r in select * from jsonb_array_elements(v) loop
          if jsonb_typeof(r) <> 'object' or exists (select 1 from jsonb_each(r) x where x.key not in ('no', 'sizeType', 'seal', 'gross', 'pkgs') or jsonb_typeof(x.value) <> 'string' or length(x.value #>> '{}') > 60) then raise exception 'The container list could not be read.'; end if;
        end loop;
      elsif jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 20000 then raise exception 'This text is too long for a BL.';
      elsif k = 'shippedOnBoard' and v #>> '{}' <> '' then
        if v #>> '{}' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Type the date as DD/MM/YYYY.'; end if;
        perform (v #>> '{}')::date;
      end if;
    end if;
    if cur is not distinct from v then continue; end if;
    if cur is distinct from b then
      v_conf := v_conf || jsonb_build_object('key', k, 'value', cur, 'by', w -> k ->> 'by', 'at', w -> k ->> 'at'); continue;
    end if;
    if v is null then e := e - k; else e := e || jsonb_build_object(k, v); end if;
    w := w || jsonb_build_object(k, jsonb_build_object('by', coalesce(v_me, 'Staff'), 'at', now()));
  end loop;
  v_new := (l.current_fields - 'bl_edits') || jsonb_build_object('bl_edits_by', w) || case when e = '{}' then '{}'::jsonb else jsonb_build_object('bl_edits', e) end;
  if e is distinct from coalesce(l.current_fields -> 'bl_edits', '{}') then update public.bls set current_fields = v_new where id = l.id; else v_new := l.current_fields; end if;
  return jsonb_build_object('fields', v_new, 'conflicts', v_conf, 'at', now(), 'version', (select x.version from public.bls x where x.id = l.id));
end $$;
revoke all on function public.kl_bl_save(uuid, jsonb, jsonb) from public, anon; grant execute on function public.kl_bl_save(uuid, jsonb, jsonb) to authenticated;

create or replace function public.kl_bl_checks(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b record; v_pay text; v_book jsonb := '[]'; v_rel text; v text; v_paid jsonb; v_mto jsonb; v_out jsonb;
begin
  select x.id, x.tenant_id, x.packages, x.gross_weight_kg into b from public.bookings x where x.id = p_booking and x.tenant_id = public.auth_tenant_id();
  if not found or not public.can_read_nvocc() or not public.kl_tenant(b.tenant_id) then return '{"bls":[]}'; end if;
  v_pay := public.kl_bl_release_problem(p_booking);
  v_paid := jsonb_build_object('problem', v_pay,
    'paid_on', (select max(i.paid_at)::date from public.invoices i where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')),
    'passed', (select jsonb_build_object('by', o.approved_by, 'at', o.approved_at, 'reason', o.reason) from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id order by o.approved_at desc limit 1),
    'asked', (select jsonb_build_object('id', a.id, 'by', a.requested_by, 'at', a.requested_at, 'reason', coalesce(a.payload ->> 'reason', a.summary)) from public.approvals a where a.booking_id = p_booking and a.tenant_id = b.tenant_id and a.entity_type = 'do_release' and a.status = 'Pending' limit 1));
  v_rel := public.release_blocked_reason(p_booking, null); v := public.booking_issue_problem(p_booking, 'BL');
  if v is not null and v is distinct from v_rel then v_book := v_book || to_jsonb(v); end if;
  if v is not null and v is not distinct from v_rel then v := public.booking_vgm_missing(p_booking); if v is not null then v_book := v_book || to_jsonb(v); end if; end if;
  select into v case
      when coalesce(b.packages, 0) > 0 and coalesce(sum(c.packages), 0) > b.packages then format('The House BLs carry %s packages but the booking declares %s. Fix the split before issuing.', sum(c.packages), b.packages)
      when coalesce(b.gross_weight_kg, 0) > 0 and coalesce(sum(c.gross_weight_kg), 0) > b.gross_weight_kg then format('The House BLs carry %s kg but the booking declares %s kg. Fix the split or the booking''s weight before issuing.', sum(c.gross_weight_kg), b.gross_weight_kg) end
    from public.bl_containers c join public.bls l on l.id = c.bl_id where c.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled';
  if v is not null then v_book := v_book || to_jsonb(v); end if;
  select jsonb_build_object('problem', public._kl_mto_problem(b.tenant_id), 'certificate', c.mto_valid_till, 'insurance', c.mto_insurance_till) into v_mto from public.company_settings c where c.tenant_id = b.tenant_id;
  select coalesce(jsonb_agg(jsonb_build_object('bl_id', l.id, 'sob', public._kl_bl_sob(l.booking_id, l.current_fields), 'sob_problem', public._kl_bl_sob_problem(l.booking_id, l.current_fields),
      'mto_pass', (select jsonb_build_object('by', p.passed_by_name, 'at', p.passed_at, 'reason', p.reason) from public.kl_bl_passes p where p.bl_id = l.id and p.what = 'mto' order by p.passed_at desc limit 1),
      'sign', case when not public._kl_bl_needs_sign(l.bl_type) then null else jsonb_build_object('approval_id', w.id, 'asked_by', w.requested_by, 'asked_at', w.requested_at, 'by', coalesce(g.approved_by_name, r.decided_by), 'at', coalesce(g.approved_at, r.decided_at),
        'reason', case when g.id is null and w.id is null then r.reject_reason end,
        'state', case when g.id is not null then 'approved' when w.id is not null and w.payload ->> 'stamp' = x.stamp then 'waiting' when w.id is not null then 'changed' when r.id is not null then 'rejected'
                      when exists (select 1 from public.kl_bl_signoffs o where o.bl_id = l.id) then 'changed' else 'none' end) end) order by l.role, l.created_at), '[]') into v_out
    from public.bls l cross join lateral (select public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields) stamp) x
    left join lateral (select * from public.kl_bl_signoffs s where s.bl_id = l.id and s.stamp = x.stamp order by s.approved_at desc limit 1) g on true
    left join lateral (select * from public.approvals a where a.entity_type = 'bl_draft_to_real' and a.entity_id = l.id::text and a.tenant_id = l.tenant_id and a.status = 'Pending' limit 1) w on true
    left join lateral (select * from public.approvals a where a.entity_type = 'bl_draft_to_real' and a.entity_id = l.id::text and a.tenant_id = l.tenant_id and a.status = 'Rejected' and a.payload ->> 'stamp' = x.stamp order by a.decided_at desc limit 1) r on true
   where l.booking_id = p_booking and l.tenant_id = b.tenant_id;
  return jsonb_build_object('booking_stamp', public._kl_bl_stamp(p_booking, '', '{}'), 'paid', v_paid, 'mto', v_mto, 'booking', v_book, 'bls', v_out);
end $$;
revoke all on function public.kl_bl_checks(uuid) from public, anon; grant execute on function public.kl_bl_checks(uuid) to authenticated;

insert into public._functions_before (migration, signature, body) values (3502, '(done)', 'select 1');
