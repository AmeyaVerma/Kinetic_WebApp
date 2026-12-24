-- 3325 (RKS audit F140, F191, F122, F10).
--  F140: on RKS a booking can be reused only while it has not sailed and no later step is done. A number an Admin put on hold as "Number free to reuse" was
--        never that shipment, so its planned dates do not stop the reuse; steps done, container dates, invoices, a BL or a line invoice still do.
--  F10:  the sell and the rates of a reused booking are taken from an Admin only, like on a new booking.
--  F122: a warning when containers have left the CFS or the ICD, or came back empty, while "DO release to CHA" is not ticked.
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.booking_reuse_blockers(uuid)', $a$  -- m6 kinetic: a Kinetic booking$a$, $b$  if public.is_rks_tenant(s.tenant_id) then -- 3325
    select string_agg(regexp_replace(q.name, '\s*\(optional\)', ''), ', ' order by q.seq) into x from (select st.name, st.seq from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
      where t.ff_shipment_id = p_id and t.unticked_at is null and not coalesce(t.skipped, false) and st.phase >= 2 order by st.seq desc limit 3) q;
    if x is not null then r := r || ('Later steps are already done (' || x || ').'); end if;
    if exists (select 1 from public.ff_containers c where c.ff_shipment_id = p_id and num_nonnulls(c.discharged_on, c.port_in_on, c.port_out_on, c.fpod_in_on, c.fpod_out_on, c.cfs_in_on, c.cfs_out_on, c.empty_dropoff_on, c.empty_pickup_on, c.stuffed_on, c.gate_in_on, c.sailed_on) > 0) then
      r := r || array['Its containers have already moved.'];
    end if;
    if not (coalesce(s.on_hold, false) and s.hold_reason like 'Number free to reuse%')
       and least(s.dsr_on_board, public.rks_ist_date(coalesce(s.pol_etd, s.etd))) <= (now() at time zone 'Asia/Kolkata')::date then
      r := r || array['It has already sailed.'];
    end if;
  end if;
  -- m6 kinetic: a Kinetic booking$b$],
    array['public.reuse_booking(uuid,jsonb,text)', $a$  p_new := coalesce(p_new, '{}'::jsonb) || jsonb_build_object('sales_owner_id'$a$, $b$  if public.is_rks_tenant(s.tenant_id) and not public.is_admin() then p_new := coalesce(p_new, '{}'::jsonb) - 'rates' || jsonb_build_object('sell_amount', 0); end if; -- 3325
  p_new := coalesce(p_new, '{}'::jsonb) || jsonb_build_object('sales_owner_id'$b$],
    array['public.rks_warnings()', $a$  select 'delivered_no_invoice', b.id, b.ref,$a$, $b$  -- 3325
  select 'moved_no_do', b.id, b.ref, x.n || case when x.n = 1 then ' container has' else ' containers have' end || ' gone out but the DO is not marked released to the CHA', 'lifecycle'
    from b join (select ff_shipment_id, count(*) n from c where coalesce(cfs_out_on, fpod_out_on, empty_dropoff_on) is not null group by 1) x on x.ff_shipment_id = b.id
   where b.booking_type = 'Import' and public.is_rks_tenant(b.tenant_id) and (public.is_admin() or public.can('rb.lifecycle.view'))
     and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where t.ff_shipment_id = b.id and t.unticked_at is null and s.code = 'imp_do_release_cha')
  union all
  select 'delivered_no_invoice', b.id, b.ref,$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3325: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
