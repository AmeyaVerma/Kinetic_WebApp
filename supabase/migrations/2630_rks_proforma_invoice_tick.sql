-- 2630: RKS "invoice raised" Lifecycle steps (Freight / Local invoice raised to customer) accept a Proforma on the booking.
-- Ameya, 21 Dec: "freight invoice raised to a customer is draft only, draft is sent, when its paid then we issue tax invoice".
-- Before: tick_ff_step refused these steps at RKS and Kinetic until an issued (locked) Tax Invoice existed.
-- After: at RKS a Proforma (draft or issued, not Cancelled/Void) is enough once it is approved (2840 maker-checker: Checker 1, Checker 2,
--   Final Checker), or if it was made before the approvals started; a Proforma still waiting on its checkers, or rejected, does not count.
--   Kinetic is unchanged. Nothing else in the function changes.
-- Base: live definition read 21 Dec, rechecked unchanged 22 and 23 Dec (md5 match, after 2840-2880); first drafted as 2440, which live already uses. Undo: 2630_undo.sql.
CREATE OR REPLACE FUNCTION public.tick_ff_step(p_ff uuid, p_step uuid, p_date date, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_me text; v_prev date; v_prev_name text;
        v_today date := (now() at time zone 'Asia/Kolkata')::date; v_date date; v_open int; v_paid boolean; v_note text; v_missing text[]; v_rks boolean;
begin
  if not public.acc_gate('rb.lifecycle.use', false) then raise exception 'You do not have access to tick a lifecycle step. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.booking_type is null then raise exception 'Choose Import or Export on the booking first.' using errcode = 'restrict_violation'; end if;
  v_rks := public.ff_rules_tenant(s.tenant_id); -- 1264: RKS and Kinetic
  select * into st from public.ff_steps_for(p_ff) where id = p_step;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and unticked_at is null) then
    raise exception 'That step is already ticked or skipped.' using errcode = 'restrict_violation';
  end if;
  if p_date is null then raise exception 'Type the Date done. Nothing fills itself.' using errcode = 'check_violation'; end if;
  v_date := p_date;
  select t.done_on, t.step_name into v_prev, v_prev_name from public.ff_lifecycle_ticks t join public.ff_steps_for(p_ff) x on x.id = t.step_id
   where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and x.seq < st.seq and x.phase is not distinct from st.phase order by x.seq desc limit 1;
  if v_prev is not null and v_date < v_prev and coalesce(trim(p_note), '') = '' then
    raise exception 'This date is earlier than "%" (%). Write the reason in the note to continue.', v_prev_name, to_char(v_prev, 'DD-Mon-YYYY') using errcode = 'check_violation';
  end if;
  v_note := nullif(trim(coalesce(p_note, '')), '');
  -- 1018: on RKS "Close shipment" needs only the containers empty returned and the invoices paid
  if st.is_closing and v_rks then
    v_missing := public.rks_close_blockers(p_ff);
    if coalesce(array_length(v_missing, 1), 0) > 0 then
      raise exception 'The shipment cannot be closed yet: %.', array_to_string(v_missing, '; ') using errcode = 'restrict_violation';
    end if;
  end if;
  if st.is_closing and not v_rks then
    select count(*) into v_open from public.ff_steps_raw(p_ff) x
     where not x.is_closing and not x.optional and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = x.id and t.unticked_at is null);
    if v_open > 0 then raise exception 'The last step can be ticked only when every other step is done or skipped (% still open).', v_open using errcode = 'restrict_violation'; end if;
    v_missing := public.ff_missing_mandatory(p_ff);
    if coalesce(array_length(v_missing, 1), 0) > 0 then
      if public.auth_role() = 'admin' and v_note is not null then v_note := 'Admin override, documents missing: ' || array_to_string(v_missing, ', ') || '. Reason: ' || v_note;
      else raise exception 'The shipment cannot be closed: these documents are missing: %. Upload them on the Documents tab. An Admin can close it with a reason.', array_to_string(v_missing, ', ') using errcode = 'restrict_violation'; end if;
    end if;
  end if;
  declare v_inv boolean;
  begin
    if public.ff_rules_tenant(s.tenant_id) and auth.uid() is not null then
      v_inv := exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Tax Invoice' and i.locked_at is not null
                         and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'));
      -- 2630 (Ameya, 21 Dec): at RKS the customer gets the Proforma as a draft and the Tax Invoice is issued only once paid,
      -- so an "invoice raised" step also takes an approved Proforma on the booking (draft or not, never cancelled or void; made before the approvals counts too)
      if st.name ilike '%invoice raised%' and not v_inv then
        if public.is_rks_tenant(s.tenant_id) then
          if not exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Proforma'
                           and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
                           and (not public._rks_appr_on(s.tenant_id, 'Proforma')
                                or i.created_at < (select r.starts_at from public._rks_appr_rules(s.tenant_id) r)
                                or public._rks_appr_ok(i.id, 'Proforma'))) then
            raise exception 'No approved Proforma or invoice for this booking yet. Make the Proforma and get it approved, then tick this step.' using errcode = 'restrict_violation';
          end if;
        else
          raise exception 'No invoice has been issued for this booking yet. Issue the invoice first, then tick this step.' using errcode = 'restrict_violation';
        end if;
      end if;
      if st.is_closing and not v_rks and not v_inv and not (public.auth_role() = 'admin' and length(trim(coalesce(p_note, ''))) > 0) then
        raise exception 'This booking has no issued invoice, so it cannot be closed. An Admin can close it with a reason in the note.' using errcode = 'restrict_violation';
      end if;
    end if;
  end;
  if s.hazmat_status = 'Haz' and coalesce(trim(s.msds_path), '') = '' and st.code in ('imp_request', 'exp_line_confirmed') then
    raise exception 'Hazardous cargo needs the MSDS PDF attached (with the UN number and IMO class) before this step.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, date_reason, ticked_by, ticked_by_name)
  values (s.tenant_id, p_ff, p_step, st.name, s.booking_type, v_date, v_note, case when v_prev is not null and v_date < v_prev then trim(p_note) end, auth.uid(), coalesce(v_me, 'Staff'));
  if st.code is not null then
    insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, updated_by_name)
    values (s.tenant_id, p_ff, st.code, v_date, coalesce(v_me, 'Staff'))
    on conflict (ff_shipment_id, step_code) do update
      set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
      where public.ff_step_dates.step_date is distinct from excluded.step_date;
  end if;
  perform public.ff_recompute_lifecycle(p_ff);
end $function$;
