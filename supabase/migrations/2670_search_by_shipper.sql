-- 2670 (Siddharth, 22 Dec: "why cant we search bookings using the shipper name? fix it"): the top search reads a shipper's name too.
-- Two or more words typed in the top search become filters (0543). Shipper joins customer, POL, POD, vessel, agent, line and commodity; it is last in
-- the list, so on a tie the field that won before still wins. The booking's shipper comes back with it, so the result can say which shipper matched.
-- Shared with Kinetic's freight jobs (1014). Runs as the caller, so row security, company separation and access are unchanged. No money is read.
create or replace function public.rks_smart_search(p_q text, p_skip text[] default '{}'::text[]) returns jsonb
language plpgsql stable security invoker set search_path to 'public' as $function$
declare
  v_t uuid := public.auth_tenant_id(); tok text; toks text[]; chips jsonb := '[]'::jsonb; where_sql text := ''; best text; bestn int; n int; f text; lbl text;
  fields text[] := array['customer_name','port_of_loading','vessel_name','agent_name','line_name','destination','commodity','shipper'];
  labels text[] := array['Customer','POL','Vessel','Agent','Line','POD','Commodity','Shipper'];
  months text[] := array['january','february','march','april','may','june','july','august','september','october','november','december'];
  mi int; res jsonb; i int; unmatched jsonb := '[]'::jsonb;
begin
  if v_t is null or not public.ff_rules_tenant(v_t) then return jsonb_build_object('chips', '[]'::jsonb, 'bookings', '[]'::jsonb); end if;
  toks := array(select lower(x) from regexp_split_to_table(trim(coalesce(p_q, '')), '\s+') x where length(x) >= 2 limit 6);
  foreach tok in array toks loop
    if tok = any (p_skip) then continue; end if;
    mi := null;
    for i in 1..12 loop if months[i] = tok or (length(tok) >= 3 and months[i] like tok || '%') then mi := i; exit; end if; end loop;
    -- "dece" is short for December, but it is also DECE TEKSTIL: a part-typed month (four letters or more) gives way to a shipper's name
    if mi is not null and length(tok) > 3 and tok <> months[mi]
       and exists (select 1 from public.ff_shipments s where s.tenant_id = v_t and s.deleted_at is null and not s.is_test and s.shipper ilike '%' || tok || '%') then mi := null; end if;
    if mi is not null then
      chips := chips || jsonb_build_object('token', tok, 'field', 'month', 'label', 'ETD ' || initcap(months[mi]));
      where_sql := where_sql || format(' and extract(month from coalesce(f.pol_etd, f.etd)) = %s', mi);
      continue;
    end if;
    best := null; bestn := 0;
    for i in 1..array_length(fields, 1) loop
      execute format('select count(*) from public.ff_shipments f where f.tenant_id = $1 and f.deleted_at is null and not f.is_test and f.%I ilike $2', fields[i]) into n using v_t, '%' || tok || '%';
      if n > bestn then bestn := n; best := fields[i]; lbl := labels[i]; end if;
    end loop;
    if best is null then unmatched := unmatched || to_jsonb(tok); continue; end if;
    chips := chips || jsonb_build_object('token', tok, 'field', best, 'label', lbl || ' ' || tok);
    where_sql := where_sql || format(' and f.%I ilike %L', best, '%' || tok || '%');
  end loop;
  execute 'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select f.id, f.ref, f.booking_type, f.customer_name, f.shipper, f.port_of_loading as pol, f.destination as pod, f.vessel_name, coalesce(f.pol_etd, f.etd) as etd
            from public.ff_shipments f where f.tenant_id = $1 and f.deleted_at is null and not f.is_test and f.parent_id is null' || where_sql || ' order by f.created_at desc limit 8) x' into res using v_t;
  return jsonb_build_object('chips', chips, 'unmatched', unmatched, 'bookings', res);
end $function$;
revoke all on function public.rks_smart_search(text, text[]) from public, anon;
grant execute on function public.rks_smart_search(text, text[]) to authenticated;
notify pgrst, 'reload schema';
