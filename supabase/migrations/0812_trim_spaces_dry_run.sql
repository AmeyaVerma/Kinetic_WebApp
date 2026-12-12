-- 0812 (M6 item 153) DRY RUN: lists the RKS rows whose text starts or ends with spaces. Changes nothing.
-- Run this first and read the list; 0813 is the separate fix that trims them. The two are never combined.
-- Covers: booking text fields (ff_shipments: parties, ports, vessel, line, agent, cargo, references and the other typed fields),
-- parties (names, address, tax ids, contact), sea ports, air ports and sea port terminals. Spaces, tabs, line breaks and
-- non-breaking spaces at either end count. Spaces inside the text are not touched.
-- Columns: table_name, row_id, label (booking number / party or port name), column_name, old_text and new_text shown in [brackets]
-- so the spaces are visible, action ('will trim', or 'left alone: <why>' for a deleted booking or one in a closed accounting period).
-- Run as the owner (psql). Read only.

create temp table if not exists m6_trim_cols (table_name text, column_name text) on commit preserve rows;
truncate m6_trim_cols;
insert into m6_trim_cols
select 'ff_shipments', c from unnest(array['customer_name','shipper','consignee','notify_party','origin','port_of_loading','destination','fpod','terminal',
  'mode','booking_type','incoterm','commodity','hs_code','packages','package_type','gross_weight_kg','container_type','number_of_containers','size_of_container',
  'seal_no','custom_seal_no','vessel_name','voyage_no','line_name','line_booking_no','agent_name','agent_contact','agent_booking_no','mbl_no','hbl_no',
  'carrier_name','carrier_booking_ref','airline','flight_no','awb_no','igm_no','igm_item_no','cha_name','cfs_name','co_loader','customer_reference',
  'special_handling','hazmat_status','un_number','imo_class','origin_agent_name','destination_agent_name','transshipment_agent','surveyor_name',
  'empty_container_yard_origin','quote_no','payment_terms','freight_terms','hbl_freight_terms','mbl_freight_terms','remark']) c
union all
select 'parties', c from unnest(array['code','legal_name','display_name','party_type','address_line','city','state','postal_code','country','pan','gstin','iec',
  'tax_id','email','phone','status','party_role','cin','tin','bin']) c
union all select 'sea_ports', c from unnest(array['name','code','country']) c
union all select 'air_ports', c from unnest(array['name','code','city','country','locode']) c
union all select 'sea_port_terminals', c from unnest(array['name','code']) c;
-- only columns that exist here
delete from m6_trim_cols m where not exists (select 1 from information_schema.columns i where i.table_schema = 'public' and i.table_name = m.table_name and i.column_name = m.column_name);

create temp table if not exists m6_trim_list (table_name text, row_id uuid, label text, column_name text, old_text text, new_text text, action text) on commit preserve rows;
truncate m6_trim_list;

do $$
declare c record; v_label text; v_skip text;
begin
  for c in select * from m6_trim_cols loop
    v_label := case c.table_name when 'ff_shipments' then 't.ref' when 'parties' then 'coalesce(t.display_name, t.legal_name)' else 't.name' end;
    v_skip := case c.table_name
      when 'ff_shipments' then $s$case when t.deleted_at is not null then 'left alone: deleted booking'
                                   when coalesce(t.lc_closed, false) and t.period_unlocked_at is null and public.period_is_closed(t.tenant_id, t.created_at::date) then 'left alone: closed accounting period'
                                   else 'will trim' end$s$
      else $s$'will trim'$s$ end;
    execute format($q$
      insert into m6_trim_list
      select %L, t.id, %s, %L, '[' || t.%I || ']',
             '[' || regexp_replace(t.%I, '^[\s ]+|[\s ]+$', '', 'g') || ']', %s
        from public.%I t
       where public.is_rks_tenant(t.tenant_id) and t.%I ~ '^[\s ]|[\s ]$'$q$,
      c.table_name, v_label, c.column_name, c.column_name, c.column_name, v_skip, c.table_name, c.column_name);
  end loop;
end $$;

select table_name, action, count(*) as rows from m6_trim_list group by 1, 2 order by 1, 2;
select table_name, label, column_name, old_text, new_text, action, row_id from m6_trim_list order by table_name, label, column_name;
