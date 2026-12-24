-- Undo 3392 (the table with the reasons stays)
CREATE OR REPLACE FUNCTION public.ff_m6_keep_etd_eta()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.pol_etd is not null and (new.etd is null
       or (tg_op = 'UPDATE' and new.pol_etd is distinct from old.pol_etd and old.etd is not distinct from old.pol_etd)) then
    new.etd := new.pol_etd;
  end if;
  if new.pod_eta is not null and (new.eta is null
       or (tg_op = 'UPDATE' and new.pod_eta is distinct from old.pod_eta and old.eta is not distinct from old.pod_eta)) then
    new.eta := new.pod_eta;
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public._ff_history_lines(p_ff uuid, p_t uuid)
 RETURNS TABLE(at timestamp with time zone, actor uuid, kind text, what text, before text, after text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with b as (
    select a.changed_at, a.actor_id, c.key, c.what, c.before, c.after, coalesce((a.new_data ->> 'version')::bigint, 0) v
      from public.audit_log a cross join lateral public._ff_booking_changes(a.action, a.old_data, a.new_data) c
     where a.table_name = 'ff_shipments' and a.record_id = p_ff and a.tenant_id = p_t),
  -- several rewrites inside one save are one change: from the first value to the last
  b1 as (select changed_at, actor_id, key, min(what) what, (array_agg(before order by v))[1] bf, (array_agg(after order by v desc))[1] af from b group by 1, 2, 3),
  c as (
    select a.changed_at, a.actor_id, c.what, c.before, c.after, coalesce(nullif(coalesce(a.new_data, a.old_data) ->> 'container_no', ''), 'No number') no
      from public.audit_log a cross join lateral public._ff_container_changes(a.old_data, a.new_data) c
     where a.table_name = 'ff_containers' and coalesce(a.new_data, a.old_data) ->> 'ff_shipment_id' = p_ff::text and a.tenant_id = p_t and a.action in ('INSERT', 'UPDATE', 'DELETE')),
  -- the same change on many containers in one save is one line
  c1 as (select changed_at, actor_id, c.what, c.before bf, c.after af, count(*) n, min(no) no from c group by 1, 2, 3, 4, 5)
  select changed_at, actor_id, 'Booking', what, bf, af from b1
   where not (actor_id is null and key in ('packages', 'gross_weight_kg', 'net_weight_kg', 'number_of_containers') and bf is not null)
     and (bf is distinct from af or key in ('new', 'closed', 'reopened', 'hold', 'test', 'cancelled', 'removed'))
  union all
  select changed_at, actor_id, 'Containers', case when n = 1 then case when no = 'No number' then 'Container' else 'Container ' || no end else n || ' containers' end || ': ' || c1.what, bf, af from c1
$function$
;
drop function if exists public.change_sailing_dates(uuid, uuid, date, date, date, jsonb, text, text);
drop function if exists public.voyage_moves(uuid);
