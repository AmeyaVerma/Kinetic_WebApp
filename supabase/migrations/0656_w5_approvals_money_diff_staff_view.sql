-- 0656 (W5): approval requests show money differences only to those who may see money. Staff read approvals_staff: the same rows, but the
-- payload, charge_payload and field_change lose every money field (replaced by one line "Changed rates · Admin only") and the summary loses amounts.
-- RKS only; Kinetic and Fedrex rows pass through unchanged. Writes still go to public.approvals. Not applied by DEV 25.

create or replace function public.is_money_key(k text) returns boolean
language sql immutable set search_path to 'public' as $$
  select exists (select 1 from regexp_split_to_table(lower(regexp_replace(k, '([a-z])([A-Z])', '\1_\2', 'g')), '[^a-z]+') w
                  where w in ('sell','buy','rate','rates','rebate','cost','costs','profit','margin','commission','amount','amounts','price','prices','fee','fees','charge','charges','tariff','balance','payable','receivable','revenue','gst','tax','tds','usd','inr','eur','aed','gbp','sgd'))
$$;

-- Removes money keys at any depth; leaves one marker if anything was removed.
create or replace function public.redact_money_json(j jsonb) returns jsonb
language plpgsql immutable set search_path to 'public' as $$
declare r jsonb := '{}'::jsonb; e record; hit boolean := false; v jsonb;
begin
  if j is null then return null; end if;
  if jsonb_typeof(j) = 'array' then
    select coalesce(jsonb_agg(public.redact_money_json(x)), '[]'::jsonb) into v from jsonb_array_elements(j) x;
    return v;
  end if;
  if jsonb_typeof(j) <> 'object' then return j; end if;
  for e in select * from jsonb_each(j) loop
    if public.is_money_key(e.key) then hit := true;
    else r := r || jsonb_build_object(e.key, public.redact_money_json(e.value)); end if;
  end loop;
  if hit then r := r || jsonb_build_object('rates', 'Changed rates · Admin only'); end if;
  return r;
end $$;

do $$
declare cols text;
begin
  select string_agg(case
           when c.column_name = 'summary' then 'case when public.is_rks_tenant(a.tenant_id) and not public.money_visible(a.tenant_id) then public.scrub_money_text(a.summary) else a.summary end as summary'
           when c.column_name in ('payload', 'charge_payload', 'field_change') and c.data_type = 'jsonb'
             then format('case when public.is_rks_tenant(a.tenant_id) and not public.money_visible(a.tenant_id) then public.redact_money_json(a.%1$I) else a.%1$I end as %1$I', c.column_name)
           else format('a.%I', c.column_name) end, ', ' order by c.ordinal_position)
    into cols from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'approvals';
  execute 'create or replace view public.approvals_staff with (security_invoker = true) as select ' || cols || ' from public.approvals a';
end $$;
grant select on public.approvals_staff to authenticated;
