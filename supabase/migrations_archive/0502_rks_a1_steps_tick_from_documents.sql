-- 0502 (RKS 10 Dec spec, A1): a lifecycle step ticks itself when the document that proves it is uploaded.
-- Rules: SI draft -> "SI Draft received"; MBL draft AND HBL draft (both) -> "MBL and HBL draft received"; MBL AND HBL (both) -> "HBL / MBL confirmation given";
-- Cargo Arrival Notice -> "Arrival notice sent"; DO -> "DO received"; line freight / line local invoice -> "Line freight / local invoice received".
-- The step list already says which document slot proves which step (lifecycle_steps.doc_slots); this uses it for RKS only.
-- Date = the date typed on upload (payload.doc_date) else the upload date. Staff can untick or change the date; an unticked step is never re-ticked by a later upload.
-- Deleting the document never unticks the step (A2 shows a warning instead).
alter table public.ff_lifecycle_ticks add column if not exists source text;
alter table public.ff_lifecycle_ticks add column if not exists source_file text;

create or replace function public.ff_doc_tick(p_ff uuid, p_code text, p_date date, p_by text, p_file text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype;
begin
  select * into s from public.ff_shipments where id = p_ff and deleted_at is null;
  if not found or s.booking_type is null then return; end if;
  select * into st from public.ff_steps_raw(p_ff) where code = p_code;
  if not found then return; end if;
  -- any earlier tick, skip or untick of this step means a person already decided: leave it
  if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = st.id) then return; end if;
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, ticked_by_name, source, source_file)
  values (s.tenant_id, p_ff, st.id, st.name, s.booking_type, p_date, 'Ticked by document upload: ' || p_file, p_by, 'document', p_file);
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
  values (s.tenant_id, p_ff, p_code, p_date, 'Upload', p_by)
  on conflict (ff_shipment_id, step_code) do update
    set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
    where public.ff_step_dates.step_date is distinct from excluded.step_date;
  perform public.ff_recompute_lifecycle(p_ff);
end $$;
revoke all on function public.ff_doc_tick(uuid, text, date, text, text) from public, anon, authenticated;

create or replace function public.ff_doc_step_date_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; r record; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_date date;
begin
  begin
    select * into s from public.ff_shipments where id = new.ff_shipment_id and deleted_at is null;
    if not found or s.booking_type is null or not public.is_rks_tenant(s.tenant_id) then return null; end if;
    begin v_date := coalesce(nullif(new.payload ->> 'doc_date', '')::date, v_today); exception when others then v_date := v_today; end;
    for r in select st.code, st.doc_slots from public.ff_steps_raw(new.ff_shipment_id) st where new.slot = any(st.doc_slots) loop
      insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
      values (s.tenant_id, s.id, r.code, v_today, 'Upload', coalesce(new.uploaded_by_name, 'Staff'))
      on conflict (ff_shipment_id, step_code) do update set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now()
        where public.ff_step_dates.step_date is null;
      if r.code = any (array['imp_si_draft','imp_bl_draft','imp_bl_confirm','imp_arrival_notice','imp_do_received','imp_line_freight_inv','imp_line_local_inv','exp_line_freight_inv','exp_line_local_inv'])
         and not exists (select 1 from unnest(r.doc_slots) sl where not exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = new.ff_shipment_id and d.slot = sl and d.deleted_at is null)) then
        perform public.ff_doc_tick(new.ff_shipment_id, r.code, v_date, coalesce(new.uploaded_by_name, 'Staff'), new.file_name);
      end if;
    end loop;
  exception when others then null;
  end;
  return null;
end $$;
