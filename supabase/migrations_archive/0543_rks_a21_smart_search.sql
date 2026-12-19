-- 0543 (RKS 10 Dec spec, A21): Ctrl-K smart search that reads words. "nitco mersin december" becomes three chips: customer, port of loading, ETD month.
-- Each word is matched against this company's own bookings (customer, POL, POD, vessel, agent, line, commodity); the field it matches most becomes its chip.
-- A month name becomes an ETD month filter. Words the person removed (p_skip) are ignored. Runs as the caller, RKS only, test and deleted bookings left out, no money is read.
create or replace function public.rks_smart_search(p_q text, p_skip text[] default '{}') returns jsonb
language plpgsql stable security invoker set search_path to 'public' as $$
declare
  v_t uuid := public.auth_tenant_id(); tok text; toks text[]; chips jsonb := '[]'::jsonb; where_sql text := ''; best text; bestn int; n int; f text; lbl text;
  fields text[] := array['customer_name','port_of_loading','vessel_name','agent_name','line_name','destination','commodity'];
  labels text[] := array['Customer','POL','Vessel','Agent','Line','POD','Commodity'];
  months text[] := array['january','february','march','april','may','june','july','august','september','october','november','december'];
  mi int; res jsonb; i int; unmatched jsonb := '[]'::jsonb;
begin
  if v_t is null or not exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%') then return jsonb_build_object('chips', '[]'::jsonb, 'bookings', '[]'::jsonb); end if;
  toks := array(select lower(x) from regexp_split_to_table(trim(coalesce(p_q, '')), '\s+') x where length(x) >= 2 limit 6);
  foreach tok in array toks loop
    if tok = any (p_skip) then continue; end if;
    mi := null;
    for i in 1..12 loop if months[i] = tok or (length(tok) >= 3 and months[i] like tok || '%') then mi := i; exit; end if; end loop;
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
  execute 'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select f.id, f.ref, f.booking_type, f.customer_name, f.port_of_loading as pol, f.destination as pod, f.vessel_name, coalesce(f.pol_etd, f.etd) as etd
            from public.ff_shipments f where f.tenant_id = $1 and f.deleted_at is null and not f.is_test and f.parent_id is null' || where_sql || ' order by f.created_at desc limit 8) x' into res using v_t;
  return jsonb_build_object('chips', chips, 'unmatched', unmatched, 'bookings', res);
end $$;
revoke all on function public.rks_smart_search(text, text[]) from public, anon;
grant execute on function public.rks_smart_search(text, text[]) to authenticated;
