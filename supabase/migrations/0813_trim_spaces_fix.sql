-- 0813 (M6 item 153) FIX: trims the spaces at the start and end of the RKS text fields that 0812 lists. Run 0812 first and read it.
-- Same fields and the same rule as 0812: booking text fields (ff_shipments), parties, sea ports, air ports, sea port terminals;
-- spaces, tabs, line breaks and non-breaking spaces at either end; text that is only spaces becomes empty (null where allowed).
-- Spaces inside the text are not touched. Deleted bookings and bookings in a closed accounting period are left alone.
-- Each row is changed on its own: if a row is refused (for example a duplicate party code after trimming), that row is left
-- as it was and the reason is written in public.m6_trim_log, and the rest carry on. public.m6_trim_log keeps what was done
-- (table, row, columns, old and new text, result); nobody but the owner can read it.
-- Safe to re-run: a second run finds nothing more to trim.

create table if not exists public.m6_trim_log (
  id bigserial primary key, run_at timestamptz not null default now(), table_name text not null, row_id uuid not null,
  columns text[] not null, old_values jsonb, new_values jsonb, result text not null);
alter table public.m6_trim_log enable row level security;
revoke all on public.m6_trim_log from public, anon, authenticated;

do $$
declare c record; r record; v_label text; v_skip text; v_sets text; v_old jsonb; v_new jsonb; n_ok int := 0; n_bad int := 0; n_skip int := 0;
begin
  create temp table m6_fix_cols (table_name text, column_name text, nullable boolean) on commit drop;
  insert into m6_fix_cols (table_name, column_name)
  select 'ff_shipments', x from unnest(array['customer_name','shipper','consignee','notify_party','origin','port_of_loading','destination','fpod','terminal',
    'mode','booking_type','incoterm','commodity','hs_code','packages','package_type','gross_weight_kg','container_type','number_of_containers','size_of_container',
    'seal_no','custom_seal_no','vessel_name','voyage_no','line_name','line_booking_no','agent_name','agent_contact','agent_booking_no','mbl_no','hbl_no',
    'carrier_name','carrier_booking_ref','airline','flight_no','awb_no','igm_no','igm_item_no','cha_name','cfs_name','co_loader','customer_reference',
    'special_handling','hazmat_status','un_number','imo_class','origin_agent_name','destination_agent_name','transshipment_agent','surveyor_name',
    'empty_container_yard_origin','quote_no','payment_terms','freight_terms','hbl_freight_terms','mbl_freight_terms','remark']) x
  union all
  select 'parties', x from unnest(array['code','legal_name','display_name','party_type','address_line','city','state','postal_code','country','pan','gstin','iec',
    'tax_id','email','phone','status','party_role','cin','tin','bin']) x
  union all select 'sea_ports', x from unnest(array['name','code','country']) x
  union all select 'air_ports', x from unnest(array['name','code','city','country','locode']) x
  union all select 'sea_port_terminals', x from unnest(array['name','code']) x;
  update m6_fix_cols m set nullable = (i.is_nullable = 'YES')
    from information_schema.columns i where i.table_schema = 'public' and i.table_name = m.table_name and i.column_name = m.column_name;
  delete from m6_fix_cols where nullable is null;

  create temp table m6_fix_list (table_name text, row_id uuid, column_name text, nullable boolean, old_text text, action text) on commit drop;
  for c in select * from m6_fix_cols loop
    v_skip := case c.table_name
      when 'ff_shipments' then $s$case when t.deleted_at is not null then 'left alone: deleted booking'
                                   when coalesce(t.lc_closed, false) and t.period_unlocked_at is null and public.period_is_closed(t.tenant_id, t.created_at::date) then 'left alone: closed accounting period'
                                   else 'will trim' end$s$
      else $s$'will trim'$s$ end;
    execute format($q$insert into m6_fix_list select %L, t.id, %L, %L, t.%I, %s from public.%I t
                      where public.is_rks_tenant(t.tenant_id) and t.%I ~ '^[\s ]|[\s ]$'$q$,
                   c.table_name, c.column_name, c.nullable, c.column_name, v_skip, c.table_name, c.column_name);
  end loop;

  perform set_config('app.key_change', '1', true);
  perform set_config('app.allow_incomplete_booking', '1', true);
  for r in select l.table_name, l.row_id, array_agg(l.column_name order by l.column_name) as cols,
                  jsonb_object_agg(l.column_name, l.old_text) as olds,
                  string_agg(format('%I = %s', l.column_name,
                    case when l.nullable then format($f$nullif(regexp_replace(%I, '^[\s ]+|[\s ]+$', '', 'g'), '')$f$, l.column_name)
                         else format($f$regexp_replace(%I, '^[\s ]+|[\s ]+$', '', 'g')$f$, l.column_name) end), ', ') as sets,
                  min(l.action) filter (where l.action <> 'will trim') as skip
             from m6_fix_list l group by l.table_name, l.row_id loop
    if r.skip is not null then
      insert into public.m6_trim_log (table_name, row_id, columns, old_values, result) values (r.table_name, r.row_id, r.cols, r.olds, r.skip);
      n_skip := n_skip + 1; continue;
    end if;
    begin
      execute format('update public.%I set %s where id = $1', r.table_name, r.sets) using r.row_id;
      execute format('select jsonb_object_agg(k, to_jsonb(t) -> k) from public.%I t, unnest($2) k where t.id = $1', r.table_name) into v_new using r.row_id, r.cols;
      insert into public.m6_trim_log (table_name, row_id, columns, old_values, new_values, result) values (r.table_name, r.row_id, r.cols, r.olds, v_new, 'trimmed');
      n_ok := n_ok + 1;
    exception when others then
      insert into public.m6_trim_log (table_name, row_id, columns, old_values, result) values (r.table_name, r.row_id, r.cols, r.olds, 'left alone: ' || sqlerrm);
      n_bad := n_bad + 1;
    end;
  end loop;
  perform set_config('app.allow_incomplete_booking', '', true);
  perform set_config('app.key_change', '', true);
  raise notice 'M6 trim: % rows trimmed, % refused (see m6_trim_log), % left alone (deleted or closed period)', n_ok, n_bad, n_skip;
end $$;
