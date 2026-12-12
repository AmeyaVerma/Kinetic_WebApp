-- Rolled-back proof for 0732. Everything is undone (the block ends by raising its result).
do $proof$
declare b jsonb; a jsonb;
begin
  b := (
  select jsonb_build_object(
    'fcl_list', (select jsonb_agg(seq||' '||code||' | '||name||case when optional then ' [opt]' else '' end order by seq) from public.lifecycle_steps s where is_rks_tenant(tenant_id) and direction='Import' and mode='Sea FCL' and active),
    'rks_import_totals', (select jsonb_object_agg(k, n) from (select lc_total||' steps' k, count(*) n from public.ff_shipments s where booking_type='Import' and deleted_at is null and is_rks_tenant(tenant_id) group by lc_total) z),
    'rks_import_next', (select jsonb_object_agg(coalesce(k,'none'), n) from (select lc_next k, count(*) n from public.ff_shipments s where booking_type='Import' and deleted_at is null and is_rks_tenant(tenant_id) group by lc_next) z),
    'non_rks_steps_hash', (select md5(string_agg(id::text||name||active::text||seq::text, ',' order by id)) from public.lifecycle_steps where not is_rks_tenant(tenant_id)),
    'rks_export_hash', (select md5(string_agg(id::text||name||active::text||seq::text, ',' order by id)) from public.lifecycle_steps where is_rks_tenant(tenant_id) and direction='Export')
  ));
  execute $mig$-- 0732 (12 Dec, Siddharth 19 + 20): RKS Import lifecycle, Sea FCL and Sea LCL lists only. Kinetic, Fedrex and every export list are untouched.
-- #19 "Booking and documents" for imports becomes:
--   Booking confirmation received; MBL and HBL draft received; MBL and HBL confirmation received from customer; MBL and HBL finalisation; Freight certificate sent.
--   HELD (Siddharth to answer first): "Booking request received" (auto-ticked by booking-document upload) and "Rates set" (the Admin rate approval) stay as they are.
--   Switched off: Enquiry from customer, Quote shared, SI checked against HBL draft (none of them has a live tick on any booking). Switching off keeps old ticks in history.
-- #20 "Arrival and containers" for imports starts with "Stuffing done" (switched off by 0620, now back on, placed after the booking steps).
-- Steps are matched by code, never by name; running this twice changes nothing.

-- 1. switch off the three dropped steps
update public.lifecycle_steps s
   set active = false
 where s.direction = 'Import' and s.mode in ('Sea FCL', 'Sea LCL')
   and s.code in ('imp_enquiry', 'imp_quote', 'imp_si_check')
   and s.active
   and public.is_rks_tenant(s.tenant_id);

-- 2. new names (codes stay, so ticks, dates and document rules keep working)
update public.lifecycle_steps s
   set name = case s.code
                when 'imp_booking_confirmed' then 'Booking confirmation received (optional)'
                when 'imp_bl_confirm' then 'MBL and HBL confirmation received from customer'
              end
 where s.direction = 'Import' and s.mode in ('Sea FCL', 'Sea LCL')
   and s.code in ('imp_booking_confirmed', 'imp_bl_confirm')
   and public.is_rks_tenant(s.tenant_id);

-- 3. two new steps after the confirmation (seq 51, 52), Documentation's, plain ticks. Freight certificate can be uploaded at its step.
insert into public.lifecycle_steps (tenant_id, direction, mode, seq, code, name, active, is_closing, kind, optional, invoicing, owner_role, doc_slots)
select b.tenant_id, 'Import', b.mode, n.seq, n.code, n.name, true, false, 'tick', false, false, 'Documentation', n.slots
  from public.lifecycle_steps b
  cross join (values
    (51, 'imp_bl_final', 'MBL and HBL finalisation', null::text[]),
    (52, 'imp_freight_cert', 'Freight certificate sent', array['FREIGHT_CERT']::text[])
  ) as n(seq, code, name, slots)
 where b.direction = 'Import' and b.mode in ('Sea FCL', 'Sea LCL') and b.code = 'imp_bl_confirm'
   and public.is_rks_tenant(b.tenant_id)
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = b.tenant_id and x.direction = 'Import' and x.mode = b.mode and x.code = n.code);

-- 4. Stuffing done back on, first in Arrival and containers (after the booking steps, before On board at 55), required
update public.lifecycle_steps s
   set active = true, seq = 53, optional = false
 where s.direction = 'Import' and s.mode in ('Sea FCL', 'Sea LCL')
   and s.code = 'imp_stuffing'
   and public.is_rks_tenant(s.tenant_id);

-- 5. every open RKS import booking re-counts its steps against the new list
do $$ declare r record; begin
  for r in select s.id from public.ff_shipments s
            where s.booking_type = 'Import' and s.deleted_at is null and public.is_rks_tenant(s.tenant_id)
  loop perform public.ff_recompute_lifecycle(r.id); end loop;
end $$;
$mig$;
  a := (
  select jsonb_build_object(
    'fcl_list', (select jsonb_agg(seq||' '||code||' | '||name||case when optional then ' [opt]' else '' end order by seq) from public.lifecycle_steps s where is_rks_tenant(tenant_id) and direction='Import' and mode='Sea FCL' and active),
    'rks_import_totals', (select jsonb_object_agg(k, n) from (select lc_total||' steps' k, count(*) n from public.ff_shipments s where booking_type='Import' and deleted_at is null and is_rks_tenant(tenant_id) group by lc_total) z),
    'rks_import_next', (select jsonb_object_agg(coalesce(k,'none'), n) from (select lc_next k, count(*) n from public.ff_shipments s where booking_type='Import' and deleted_at is null and is_rks_tenant(tenant_id) group by lc_next) z),
    'non_rks_steps_hash', (select md5(string_agg(id::text||name||active::text||seq::text, ',' order by id)) from public.lifecycle_steps where not is_rks_tenant(tenant_id)),
    'rks_export_hash', (select md5(string_agg(id::text||name||active::text||seq::text, ',' order by id)) from public.lifecycle_steps where is_rks_tenant(tenant_id) and direction='Export')
  ));
  raise exception 'PROOF_0732 %', jsonb_build_object('before', b, 'after', a)::text;
end $proof$;
