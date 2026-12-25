-- Undo 3404: every record back to its kept old values. A file somebody has moved or removed since is left where it is.
do $u$
declare b record; f uuid;
begin
  for b in select * from public._data_before_3404 order by kind = 'bell' loop
    if b.kind = 'file' then
      update public.ff_doc_files x set slot = b.was ->> 'slot', version = (select coalesce(max(version), 0) + 1 from public.ff_doc_files o where o.ff_shipment_id = x.ff_shipment_id and o.slot = b.was ->> 'slot'),
             file_name = b.was ->> 'file_name', payload = nullif(b.was -> 'payload', 'null'::jsonb), visible_to_portal = (b.was ->> 'visible_to_portal')::boolean,
             approved_at = (b.was ->> 'approved_at')::timestamptz, approved_by_name = b.was ->> 'approved_by_name'
       where x.id = b.id and x.deleted_at is null and x.payload -> 'moved' -> -1 ->> 'by' = 'Correction';
    elsif b.kind = 'check' then
      update public.bl_checks set results = b.was -> 'results', mismatches = (b.was ->> 'mismatches')::int, unreadable = (b.was ->> 'unreadable')::int,
             delivery_agent_ok = (b.was ->> 'delivery_agent_ok')::boolean, status = b.was ->> 'status' where id = b.id;
    elsif b.kind = 'bell' then update public.notifications set read_at = null, title = b.was ->> 'title', body = b.was ->> 'body' where id = b.id and (read_at is null or read_at = (b.was ->> 'at')::timestamptz);
    elsif b.kind = 'mail' then update public.notification_outbox set status = b.was ->> 'status' where id = b.id and status = 'Expired';
    elsif b.kind = 'tick' then
      update public.ff_lifecycle_ticks t set unticked_at = null, unticked_by = null, unticked_by_name = null, untick_reason = null where t.id = b.id and t.unticked_by_name = 'Invoicing'
         and not exists (select 1 from public.ff_lifecycle_ticks o where o.ff_shipment_id = t.ff_shipment_id and o.step_id = t.step_id and o.unticked_at is null) returning t.ff_shipment_id into f;
      if f is not null then
        update public.ff_step_dates d set step_date = t.done_on from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.id = b.id and d.ff_shipment_id = f and d.step_code = st.code and d.step_date is null;
        perform public.ff_recompute_lifecycle(f); end if;
    end if;
  end loop;
end $u$;
drop table if exists public._data_before_3404;
