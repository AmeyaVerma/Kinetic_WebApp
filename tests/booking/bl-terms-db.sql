-- 4055: Prepaid or Collect on the MBL and HBL against the booking. Run on a copy only; everything is rolled back.
begin;
set local session_replication_role = replica;
do $t$
declare b record; m uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); h uuid := gen_random_uuid(); n int := 0; j jsonb; d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for b in select distinct on (t.company_kind) s.*, t.company_kind kind from public.ff_shipments s join public.tenants t on t.id = s.tenant_id
            where t.company_kind in ('rks', 'kinetic') and exists (select 1 from public._rks_chk_open(t.id, d) o where o.id = s.id) order by t.company_kind, s.ref loop
    n := n + 1; m := gen_random_uuid(); m2 := gen_random_uuid(); h := gen_random_uuid();
    delete from public.ff_doc_files f where f.ff_shipment_id = b.id and f.slot ~ '^(MBL|HBL)';
    update public.ff_shipments set mbl_freight_terms = 'Collect', hbl_freight_terms = null, freight_terms = null where id = b.id;
    insert into public.ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, file_name, storage_path, uploaded_at) values
      (m, b.tenant_id, b.id, 'MBL_DRAFT', 901, 'TEST-m.pdf', 'x', now()), (h, b.tenant_id, b.id, 'HBL_DRAFT', 901, 'TEST-h.pdf', 'x', now());
    insert into public.bl_auto_reads (tenant_id, ff_shipment_id, doc_file_id, slot, reader_version, outcome, read) values
      (b.tenant_id, b.id, m, 'MBL_DRAFT', 1, 'read', '{"freight_terms":"Prepaid"}'), (b.tenant_id, b.id, h, 'HBL_DRAFT', 1, 'read', '{"freight_terms":"Collect"}');
    if (select string_agg(t.bl || ':' || t.says || ':' || coalesce(t.booked, '-') || ':' || t.draft, ' ' order by t.bl desc) from public._bl_terms(b.tenant_id, b.id) t) is distinct from 'MBL:Prepaid:Collect:true HBL:Collect:-:true' then raise exception '% 1: %', b.kind, (select string_agg(t::text, ' ') from public._bl_terms(b.tenant_id, b.id) t); end if;
    select to_jsonb(x) into j from public._rks_morning_facts(b.tenant_id, d) x where x.rule = 'm_bl_terms' and x.item = b.id;
    if j ->> 'tag' <> 'Wrong' or j ->> 'tone' <> 'red' or j ->> 'what' not like '%the MBL says Prepaid, the booking says Collect; the HBL says Collect, the booking is blank' then raise exception '% 2: %', b.kind, j; end if;
    -- the final MBL counts before the draft, and agrees
    insert into public.ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, file_name, storage_path, uploaded_at) values (m2, b.tenant_id, b.id, 'MBL', 901, 'TEST-m2.pdf', 'x', now() - interval '1 day');
    insert into public.bl_checks (tenant_id, ff_shipment_id, doc_file_id, slot, read, status) values (b.tenant_id, b.id, m2, 'MBL', '{"freight_terms":"Collect"}', 'ok');
    update public.ff_shipments set hbl_freight_terms = 'Collect' where id = b.id;
    if exists (select 1 from public._bl_terms(b.tenant_id, b.id)) then raise exception '% 3', b.kind; end if;
    -- a final BL that could not be read says nothing, and the older draft is not used in its place
    update public.bl_checks set read = '{}' where doc_file_id = m2;
    if exists (select 1 from public._bl_terms(b.tenant_id, b.id)) then raise exception '% 4', b.kind; end if;
    -- another company sees nothing of it
    if exists (select 1 from public._bl_terms(gen_random_uuid(), b.id)) then raise exception '% 5', b.kind; end if;
  end loop;
  if n <> 2 then raise exception 'not both companies: %', n; end if;
  raise notice 'bl terms: all passed for % companies', n;
end $t$;
set local session_replication_role = origin;
-- signed in as staff: allowed for the booking's company only
do $t$
declare s record; begin
  select x.id, x.tenant_id into s from public.ff_shipments x where x.deleted_at is null and x.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' limit 1;
  perform set_config('request.jwt.claims', '{}', true);
  if public.bl_terms_check(s.id) <> '[]' then raise exception 'signed out'; end if;
end $t$;
rollback;
