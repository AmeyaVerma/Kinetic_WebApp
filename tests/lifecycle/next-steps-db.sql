-- 4037: the next step, the invoices to make and the notices say what is true. Run on a local copy that has 4037; nothing is kept.
\set QUIET 1
begin;
do $t$ declare c record; n int; ff uuid; seen int := 0; nm text; begin
  for c in select t.id, t.name from tenants t where is_rks_tenant(t.id) or kl_tenant(t.id) loop
    -- an import that goes on to an ICD: the two CFS steps carry its name and its own two dates tick them
    select f.id into ff from ff_shipments f where f.tenant_id = c.id and f.booking_type = 'Import' and f.deleted_at is null and f.parent_id is null and f.lc_closed is not true and f.closed_at is null
      and exists (select 1 from ff_containers x where x.ff_shipment_id = f.id) order by f.ref desc limit 1;
    if ff is null then raise notice 'skip %: no import with containers', c.name; continue; end if;
    set local session_replication_role = replica;
    update ff_shipments set destination = 'Nhava Sheva', fpod = 'ICD SAMPLE', destination_port_id = null, fpod_port_id = null where id = ff; set local session_replication_role = origin;
    select count(*) into n from ff_steps_raw(ff) s where s.code = 'imp_cfs_in' and s.name = 'ICD SAMPLE in' and s.container_field = 'fpod_in_on' or s.code = 'imp_cfs_out' and s.name = 'ICD SAMPLE out' and s.container_field = 'fpod_out_on';
    if n <> 2 then raise exception 'FAIL %: the ICD steps, % of 2', c.name, n; end if;
    set local session_replication_role = replica; update ff_shipments set fpod = 'Nhava Sheva' where id = ff; set local session_replication_role = origin;
    select count(*) into n from ff_steps_raw(ff) s where s.code in ('imp_cfs_in', 'imp_cfs_out') and s.container_field in ('cfs_in_on', 'cfs_out_on');
    if n <> 2 then raise exception 'FAIL %: the CFS steps of a Nhava Sheva booking, % of 2', c.name, n; end if;
    raise notice 'ok  %: ICD and CFS steps', c.name;
  end loop;
  -- Kinetic NVOCC: an invoice step with no invoice of that kind behind it is not ticked by hand
  for c in select b.id, p.id as who from bookings b join profiles p on p.tenant_id = b.tenant_id where kl_tenant(b.tenant_id) and not coalesce(b.cancelled, false) and not exists (select 1 from invoices i where i.booking_id = b.id)
      and not exists (select 1 from ff_invoice_steps e where e.booking_id = b.id) and b.id = (select x.id from bookings x where kl_tenant(x.tenant_id) and not coalesce(x.cancelled, false) and not exists (select 1 from invoices i where i.booking_id = x.id) and not exists (select 1 from ff_invoice_steps e where e.booking_id = x.id) limit 1) loop
    perform set_config('request.jwt.claims', json_build_object('sub', c.who, 'role', 'authenticated')::text, true);
    begin perform kl_invoice_step_tick(c.id, 'local', current_date); nm := 'ticked'; exception when others then nm := sqlerrm; end;
    if nm = 'ticked' then raise exception 'FAIL: the local invoice step was ticked with no invoice'; end if;
    if nm like 'There is no local invoice on this booking yet%' then seen := seen + 1; end if;
  end loop;
  if seen = 0 then raise exception 'FAIL: nobody who keeps the invoice steps was told that the invoice is missing (last: %)', nm; end if;
  raise notice 'ok  NVOCC invoice step without an invoice is refused, for % people', seen;
end $t$;
rollback;
