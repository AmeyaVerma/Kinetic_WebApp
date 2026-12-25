CREATE OR REPLACE FUNCTION public.kl_voyage_for(p_tenant uuid, p_vessel_id text, p_vessel_name text, p_voyage text, p_etd date, p_eta date, p_pol text, p_pod text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare v_vessel uuid; v_voy uuid;
  v_name text := nullif(upper(btrim(coalesce(p_vessel_name, ''))), '');
  v_vno  text := nullif(upper(btrim(coalesce(p_voyage, ''))), '');
  v_prev text := coalesce(current_setting('app.master_change_apply', true), '');
begin
  if v_vno is null or p_tenant is null then return null; end if;
  if coalesce(p_vessel_id, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_vessel from public.vessels where id = p_vessel_id::uuid and tenant_id = p_tenant; end if;
  if v_vessel is null and v_name is not null then
    select id into v_vessel from public.vessels where tenant_id = p_tenant and upper(btrim(name)) = v_name order by created_at limit 1; end if;
  if v_vessel is null then
    if v_name is null then return null; end if;
    perform set_config('app.master_change_apply', '1', true);
    insert into public.vessels (tenant_id, name) values (p_tenant, v_name) returning id into v_vessel;
    perform set_config('app.master_change_apply', v_prev, true);
  end if;
  select id into v_voy from public.vessel_voyages where vessel_id = v_vessel and upper(btrim(coalesce(voyage, ''))) = v_vno order by created_at limit 1;
  if v_voy is null then
    perform set_config('app.master_change_apply', '1', true);
    insert into public.vessel_voyages (tenant_id, vessel_id, voyage, pol_etd, pod_eta, pol, pod)
    values (p_tenant, v_vessel, v_vno, p_etd, p_eta, nullif(btrim(coalesce(p_pol, '')), ''), nullif(btrim(coalesce(p_pod, '')), '')) returning id into v_voy;
    perform set_config('app.master_change_apply', v_prev, true);
  end if;
  return v_voy;
end $function$;
