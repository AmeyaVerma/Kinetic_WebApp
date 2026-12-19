-- 1920 proof: run on live in a block that is rolled back, so nothing stays. Applied file pasted in.
begin;
create temp table proof(n int, what text, ok boolean, detail text);
create temp table before_rows as select tenant_id, booking_type, items from public.docs_required;
create temp table before_dm as
  select i.id, public._ff_docs_missing(i.ff_shipment_id, i.party_id) m from public.invoices i
   where public._rks_tenant(i.tenant_id) and i.type = 'AR' and i.doc_kind = 'Proforma' and i.ff_shipment_id is not null and i.deleted_at is null
     and coalesce(i.status, '') not in ('Cancelled', 'Void');
insert into public.docs_required (tenant_id, booking_type, items, updated_at, updated_by)
select t.id, b.booking_type, '{}'::text[], now(), 'Ameya (SQL 1920)'
  from public.tenants t cross join (values ('Export'), ('Import')) b(booking_type) where t.name ilike 'rks%'
on conflict (tenant_id, booking_type) do update set items = excluded.items, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
insert into proof select 1, 'RKS Export and Import lists empty', count(*) = 2 and bool_and(cardinality(d.items) = 0), count(*)::text
  from public.docs_required d join public.tenants t on t.id = d.tenant_id where t.name ilike 'rks%';
insert into proof select 2, 'no other company row changed', not exists (
  select d.tenant_id, d.booking_type, d.items from public.docs_required d join public.tenants t on t.id = d.tenant_id where t.name not ilike 'rks%'
  except select b.tenant_id, b.booking_type, b.items from before_rows b), '';
insert into proof select 3, 'no papers left on open RKS drafts', coalesce(bool_and(jsonb_array_length(public._ff_docs_missing(i.ff_shipment_id, i.party_id) -> 'docs') = 0), true), count(*)::text
  from public.invoices i where public._rks_tenant(i.tenant_id) and i.type = 'AR' and i.doc_kind = 'Proforma' and i.ff_shipment_id is not null and i.deleted_at is null
   and coalesce(i.status, '') not in ('Cancelled', 'Void');
insert into proof select 4, 'KYC result unchanged on every draft', coalesce(bool_and((b.m ->> 'kyc') is not distinct from (public._ff_docs_missing(i.ff_shipment_id, i.party_id) ->> 'kyc')), true), count(*)::text
  from before_dm b join public.invoices i on i.id = b.id;
insert into proof select 5, 'papers were asked for before', coalesce(bool_or(jsonb_array_length(b.m -> 'docs') > 0), false), count(*)::text from before_dm b;
-- undo puts the default back
delete from public.docs_required d using public.tenants t
 where d.tenant_id = t.id and t.name ilike 'rks%' and d.booking_type in ('Export', 'Import') and d.updated_by = 'Ameya (SQL 1920)';
insert into proof select 6, 'undo restores the default papers', coalesce(bool_and(jsonb_array_length(public._ff_docs_missing(i.ff_shipment_id, i.party_id) -> 'docs') = jsonb_array_length(b.m -> 'docs')), true), count(*)::text
  from before_dm b join public.invoices i on i.id = b.id;
select * from proof order by n;
rollback;
