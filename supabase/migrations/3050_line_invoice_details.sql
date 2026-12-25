/* Siddharth, 24 Dec: "yes, build the line invoice reader". What a line's invoice says is kept with the uploaded file (sales_purchase_docs): number, dates, amounts, charges, BL, containers.
   Read from the PDF on upload and checked by the person who uploads. It is not a bill: nothing is written to Zoho, nothing is linked, paid or approved. The Company report uses the amount until the Zoho bill
   with that number is in, then the Zoho bill. Buy is compared only for Admins. */
alter table public.sales_purchase_docs add column if not exists inv_date date, add column if not exists inv_due date, add column if not exists inv_currency text, add column if not exists inv_taxable numeric, add column if not exists inv_gst numeric,
  add column if not exists inv_total numeric, add column if not exists inv_read jsonb, add column if not exists inv_checked_by text, add column if not exists inv_checked_at timestamptz;

create or replace function public._purchase_tight(p text) returns text language sql immutable set search_path to 'public' as $$ select nullif(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]+', '', 'g'), '') $$;

create or replace function public.purchase_doc_details_set(p_doc uuid, p jsonb, p_checked boolean default true) returns void language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype; v_num numeric; k text; v_me text;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not (public._purchase_doc_may_open() or (public._purchase_doc_may_add() and d.uploaded_by = auth.uid())) then raise exception 'You cannot change this purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  if not p_checked and (d.inv_checked_at is not null or d.inv_read is not null) then return; end if;
  foreach k in array array['taxable', 'gst', 'total'] loop
    v_num := nullif(p ->> k, '')::numeric; if v_num is not null and (v_num < 0 or v_num > 1000000000) then raise exception 'The amounts are not right.' using errcode = 'check_violation'; end if;
  end loop;
  if nullif(p ->> 'currency', '') is not null and p ->> 'currency' not in ('INR', 'USD', 'EUR') then raise exception 'Choose INR, USD or EUR.' using errcode = 'check_violation'; end if;
  if length(coalesce(p ->> 'charges', '')) > 20000 or length(coalesce(p ->> 'boxes', '')) > 10000 then raise exception 'Too much was read from this file.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.sales_purchase_docs set
    vendor = case when p_checked then coalesce(nullif(left(trim(coalesce(p ->> 'vendor', '')), 200), ''), vendor) else coalesce(vendor, nullif(left(p ->> 'vendor', 200), '')) end,
    vendor_invoice_no = case when p_checked then nullif(left(trim(coalesce(p ->> 'no', '')), 100), '') else coalesce(vendor_invoice_no, nullif(left(p ->> 'no', 100), '')) end,
    inv_date = nullif(p ->> 'date', '')::date, inv_due = nullif(p ->> 'due', '')::date, inv_currency = case when nullif(p ->> 'total', '') is not null then coalesce(nullif(p ->> 'currency', ''), 'INR') end,
    inv_taxable = nullif(p ->> 'taxable', '')::numeric, inv_gst = nullif(p ->> 'gst', '')::numeric, inv_total = nullif(p ->> 'total', '')::numeric,
    inv_read = case when p ? 'charges' or inv_read is null then jsonb_build_object('charges', coalesce(p -> 'charges', '[]'), 'boxes', coalesce(p -> 'boxes', '[]'), 'bl', p ->> 'bl', 'text', left(p ->> 'text', 2000)) else inv_read end,
    inv_checked_by = case when p_checked then coalesce(v_me, 'Staff') end, inv_checked_at = case when p_checked then now() end
   where id = d.id;
end $$;

/* What to look at before the file is saved: the invoice of another booking, or one that is already in. */
create or replace function public.purchase_invoice_check(p_ff uuid, p_booking uuid, p_no text, p_bl text, p_boxes text[] default '{}', p_doc uuid default null) returns text[] language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; v_out text[] := '{}'; v_no text := public._purchase_tight(p_no); v_bl text := public._purchase_tight(p_bl); v_bx text[]; v_mine text[]; v_ref text; x record; v_bl_ok boolean := false; v_hit int;
begin
  if not (public._purchase_doc_may_add() or public._purchase_doc_may_open()) then raise exception 'You cannot upload purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  if length(v_no) >= 4 then
    for x in select d.uploaded_by_name n, d.created_at a, coalesce((select f.ref from public.ff_shipments f where f.id = d.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = d.booking_id)) ref
               from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null and d.id is distinct from p_doc and public._purchase_tight(d.vendor_invoice_no) = v_no order by d.created_at limit 3 loop
      v_out := v_out || format('%s is already uploaded%s, by %s on %s.', p_no, case when x.ref is not null then ' on ' || x.ref else '' end, x.n, to_char(x.a at time zone 'Asia/Kolkata', 'DD Mon YYYY'));
    end loop;
  end if;
  select coalesce(array_agg(distinct public._purchase_tight(b)), '{}') into v_bx from unnest(coalesce(p_boxes, '{}')) b where length(public._purchase_tight(b)) = 11;
  if p_ff is not null then
    select * into s from public.ff_shipments where id = p_ff and tenant_id = v_t; if not found then return v_out; end if;
    v_bl_ok := length(v_bl) >= 6 and v_bl in (public._purchase_tight(s.mbl_no), public._purchase_tight(s.hbl_no));
    select coalesce(array_agg(public._purchase_tight(container_no)) filter (where container_no is not null), '{}') into v_mine from public.ff_containers where ff_shipment_id = p_ff;
  elsif p_booking is not null then
    select coalesce(array_agg(public._purchase_tight(container_no)) filter (where container_no is not null), '{}') into v_mine from public.containers where booking_id = p_booking and tenant_id = v_t;
  end if;
  if v_bl_ok then return v_out; end if;
  select count(*) into v_hit from unnest(v_bx) b where b = any (coalesce(v_mine, '{}'));
  if v_hit > 0 and (length(coalesce(v_bl, '')) < 6 or s.mbl_no is null) then return v_out; end if;
  select f.ref into v_ref from public.ff_shipments f where f.tenant_id = v_t and f.deleted_at is null and f.id is distinct from p_ff and length(v_bl) >= 6 and v_bl in (public._purchase_tight(f.mbl_no), public._purchase_tight(f.hbl_no)) order by f.parent_id nulls first limit 1;
  if v_ref is null and v_hit = 0 and cardinality(v_bx) > 0 then
    select f.ref into v_ref from public.ff_containers c join public.ff_shipments f on f.id = c.ff_shipment_id where f.tenant_id = v_t and f.deleted_at is null and f.id is distinct from p_ff and public._purchase_tight(c.container_no) = any (v_bx)
     group by f.ref, f.created_at order by count(*) desc, f.created_at desc limit 1;
  end if;
  if v_ref is not null then
    v_out := v_out || case when p_ff is null and p_booking is null then format('This looks like the invoice of booking %s.', v_ref) else format('This is the invoice of booking %s, not of this one%s.', v_ref, case when length(v_bl) >= 6 then ' (BL ' || p_bl || ')' else '' end) end;
  elsif p_ff is not null and length(v_bl) >= 6 and nullif(trim(coalesce(s.mbl_no, '')), '') is not null then
    v_out := v_out || format('BL %s on the invoice is not this booking''s BL (%s).', p_bl, s.mbl_no) || case when cardinality(v_bx) > 0 and cardinality(v_mine) > 0 and v_hit = 0 then array['None of its containers is on this booking either.'] else '{}'::text[] end;
  elsif cardinality(v_bx) > 0 and cardinality(coalesce(v_mine, '{}')) > 0 and v_hit = 0 then
    v_out := v_out || 'None of the containers on the invoice is on this booking.'::text;
  end if;
  return v_out;
end $$;

/* Admins only: the line's ocean freight against the buy of a Collect booking. Null when they agree or there is nothing to compare. */
create or replace function public._purchase_buy_note(p_doc uuid) returns text language sql stable security definer set search_path to 'public' as $$
  with d as (select x.inv_read, x.ff_shipment_id ff from public.sales_purchase_docs x join public.ff_shipments s on s.id = x.ff_shipment_id where x.id = p_doc and coalesce(s.mbl_freight_terms, '') ~* '^collect'),
  c as (select ch ->> 'cur' cur, (ch ->> 'rate')::numeric rate, (ch ->> 'qty')::numeric qty, ch ->> 'name' ~* 'sea ?freight|ocean freight|basic freight' fr from d cross join lateral jsonb_array_elements(case jsonb_typeof(d.inv_read -> 'charges') when 'array' then d.inv_read -> 'charges' else '[]' end) ch),
  f as (select cur, rate, qty, (select sum(c2.rate) from c c2 where c2.cur = c.cur and c2.qty = c.qty) all_in from c where fr and rate > 0),
  b as (select distinct coalesce(a.currency, 'USD') cur, a.buy_rate from d join public.ff_agent_rates a on a.ff_shipment_id = d.ff where a.buy_rate > 0)
  select string_agg(format('The line charged %s %s per container; the buy is %s.', f.cur, trim(to_char(f.rate, 'FM999,999,990.##'), '.'), (select string_agg(b.cur || ' ' || trim(to_char(b.buy_rate, 'FM999,999,990.##'), '.'), ' or ') from b)), ' ')
    from f where exists (select 1 from b) and not exists (select 1 from b where b.cur = f.cur and (abs(b.buy_rate - f.rate) < 0.01 or abs(b.buy_rate - f.all_in) < 0.01))
$$;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.purchase_docs_list(uuid,uuid,uuid,boolean)', '''by'', d.uploaded_by_name,', '''by'', d.uploaded_by_name, ''read'', d.inv_read is not null, ''may_edit'', v_open or (v_add and d.uploaded_by = auth.uid()),
      ''inv'', case when (v_open or d.uploaded_by = auth.uid()) and d.inv_read is not null then jsonb_build_object(''date'', d.inv_date, ''due'', d.inv_due, ''currency'', d.inv_currency, ''taxable'', d.inv_taxable, ''gst'', d.inv_gst, ''total'', d.inv_total, ''checked_by'', d.inv_checked_by,
          ''bl'', d.inv_read ->> ''bl'', ''boxes'', d.inv_read -> ''boxes'', ''charges'', d.inv_read -> ''charges'') end,
      ''buy_note'', case when public.is_admin() then public._purchase_buy_note(d.id) end,');
select pg_temp.swap('public.md_company_report()', '              order by (z.zoho_id = d.zoho_bill_id) desc nulls last limit 1)))
     from public.sales_purchase_docs d', '              order by (z.zoho_id = d.zoho_bill_id) desc nulls last limit 1),
       -- 3050: what the uploaded invoice itself says, used until its Zoho bill is in
       ''rd'', case when d.inv_total > 0 then (select jsonb_build_object(''id'', d.id, ''no'', coalesce(d.vendor_invoice_no, d.file_name), ''status'', ''uploaded'', ''inr'', round(d.inv_total * q.fx), ''bal'', greatest(0, round(d.inv_total * q.fx - (select coalesce(sum(b.amount), 0) from public.bank_txn_links b where b.purchase_doc_id = d.id and b.removed_at is null))),
              ''net'', round(coalesce(d.inv_taxable, d.inv_total - coalesce(d.inv_gst, 0)) * q.fx, 2), ''txt'', d.inv_read ->> ''text'', ''date'', d.inv_date, ''due'', d.inv_due)
            from (select case coalesce(d.inv_currency, ''INR'') when ''INR'' then 1 else (select r.rate_inr from public.fx_rates r where r.tenant_id = v_t and r.currency = d.inv_currency order by r.rate_date desc limit 1) end fx) q where q.fx is not null) end))
     from public.sales_purchase_docs d');

do $g$ begin
  revoke execute on function public._purchase_buy_note(uuid), public._purchase_tight(text) from public, anon, authenticated;
  revoke execute on function public.purchase_doc_details_set(uuid, jsonb, boolean), public.purchase_invoice_check(uuid, uuid, text, text, text[], uuid) from public, anon;
  grant execute on function public.purchase_doc_details_set(uuid, jsonb, boolean), public.purchase_invoice_check(uuid, uuid, text, text, text[], uuid) to authenticated;
end $g$;

create or replace function pg_temp.be(u text) returns void language plpgsql as $$ begin update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = u::uuid;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('app.auth_tenant_c', '', true); end $$;
do $t$
declare f14 uuid; f15 uuid; w text[]; dd uuid; j jsonb; x jsonb; n int; v_sid text := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; v_sud text := 'be7d3715-3883-4584-82d2-323e96d64cc8'; r0 jsonb;
begin
  begin
    select id into f14 from public.ff_shipments where ref = 'RKSF2627000014'; select id into f15 from public.ff_shipments where ref = 'RKSF2627000015';
    perform pg_temp.be(v_sud);
    if public.purchase_invoice_check(f14, null, 'NEW-1234', 'MEDUY5116965', array['MSBU1130531']) <> '{}' then raise exception 'I1'; end if;
    w := public.purchase_invoice_check(f14, null, 'NEW-1234', 'MEDUY5118664', array['MSBU1831275']); if cardinality(w) <> 1 or w[1] not like '%RKSF2627000015, not of this one%' then raise exception 'I2 %', w; end if;
    w := public.purchase_invoice_check(f14, null, 'INIMHC27080133', 'ISB2087746', array['CAAU2844376']); if cardinality(w) < 1 then raise exception 'I3 %', w; end if; raise notice 'CMA: %', w;
    w := public.purchase_invoice_check(null, null, 'X-99887', 'MEDUY5118664', '{}'); if w[1] not like 'This looks like%0015%' then raise exception 'I4 %', w; end if;
    w := public.purchase_invoice_check((select id from public.ff_shipments where ref = 'RKSF2627000012'), null, 'inmumpd 260053602', 'MEDUY5117062', '{}'); if cardinality(w) <> 1 or w[1] not like '%already uploaded%' then raise exception 'I5 %', w; end if;
    select id into dd from public.sales_purchase_docs where file_name like '%INMUMPM260088637%' and removed_at is null;
    perform public.purchase_doc_details_set(dd, '{"vendor":"MSC","no":"INMUMPM260088637","date":"2026-12-14","due":"2026-12-14","currency":"INR","taxable":838307.61,"gst":41915.34,"total":880222.95,"bl":"MEDUY5118664","boxes":["MSBU1831275"],"text":"SEA FREIGHT","charges":[{"name":"EXTENDED PROTECTION CHARGE","qty":9,"rate":8,"cur":"USD","inr":6892.56},{"name":"SEAFREIGHT","qty":9,"rate":965,"cur":"USD","inr":831415.05}]}', true);
    perform public.purchase_doc_details_set(dd, '{"total":5}', false);
    if (select inv_total from public.sales_purchase_docs where id = dd) <> 880222.95 then raise exception 'I6 an automatic read replaced a checked one'; end if;
    perform pg_temp.be(v_sid);
    insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, buy_rate) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', f15, '20GP', 'USD', 950) on conflict do nothing;
    update public.ff_agent_rates set buy_rate = 950, currency = 'USD' where ff_shipment_id = f15;
    select v into j from jsonb_array_elements(public.purchase_docs_list(f15) -> 'docs') v where v ->> 'id' = dd::text;
    if j ->> 'buy_note' not like '%USD 965 per container; the buy is USD 950.%' or (j -> 'inv' ->> 'total')::numeric <> 880222.95 then raise exception 'I7 %', j; end if;
    update public.ff_agent_rates set buy_rate = 973 where ff_shipment_id = f15; if public._purchase_buy_note(dd) is not null then raise exception 'I8 all-in rate'; end if;
    update public.ff_agent_rates set buy_rate = 950 where ff_shipment_id = f15;
    r0 := public.md_company_report(); select v into x from jsonb_array_elements(r0 -> 'buys') v where v ->> 'id' = dd::text; if x is not null and (x -> 'rd' ->> 'inr')::numeric <> 880223 then raise exception 'I9 %', x; end if;
    perform pg_temp.be(v_sud);
    select v into j from jsonb_array_elements(public.purchase_docs_list(f15) -> 'docs') v where v ->> 'id' = dd::text; if j ->> 'buy_note' is not null then raise exception 'I10 buy shown to staff'; end if;
    perform pg_temp.be('0137b53c-1264-43df-82ca-938a564fc977');
    if not public._purchase_doc_may_open() then begin perform public.purchase_doc_details_set(dd, '{"total":1}', true); raise exception 'I11'; exception when insufficient_privilege then null; end; end if;
    raise exception 'TESTS_OK';
  exception when others then if sqlerrm <> 'TESTS_OK' then raise; end if; end;
end $t$;
