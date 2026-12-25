-- Undo 3390
drop trigger if exists ac_guard_ff_net_gross on public.ff_shipments;
drop function if exists public.guard_ff_net_gross();
CREATE OR REPLACE FUNCTION public.ff_container_totals()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid := coalesce(new.ff_shipment_id, old.ff_shipment_id); v_pk numeric; v_net numeric; v_gr numeric; v_cnt int;
begin
  select count(*), coalesce(sum(nullif(regexp_replace(coalesce(packages, ''), '[^0-9.]', '', 'g'), '')::numeric), 0), coalesce(sum(net_weight_kg), 0), coalesce(sum(gross_weight_kg), 0)
    into v_cnt, v_pk, v_net, v_gr from public.ff_containers where ff_shipment_id = v_id;
  perform set_config('app.container_totals', '1', true);
  update public.ff_shipments set packages = case when v_cnt > 0 and v_pk > 0 then v_pk::text else packages end,
         net_weight_kg = case when v_cnt > 0 and v_net > 0 then v_net else net_weight_kg end,
         gross_weight_kg = case when v_cnt > 0 and v_gr > 0 then v_gr::text else gross_weight_kg end
   where id = v_id and public.ff_rules_tenant(ff_shipments.tenant_id);
  perform set_config('app.container_totals', '', true);
  return null;
end $function$
;
drop function if exists public._kg(text);
