-- Shared by the tests of this folder: the real people of a LOCAL database copy, allowed and refused. The caller begins a transaction and rolls it back.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
create temp table people_ (who text primary key, id uuid); grant select on people_ to public;
insert into people_ values ('sid', '594349ec-eea9-40e1-82c9-3cf75ec36ac2'), ('capt', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'), ('seema', '75e73303-a118-4169-a636-e74549d5e03e'),
  ('sud', 'be7d3715-3883-4584-82d2-323e96d64cc8'), ('chi', '0137b53c-1264-43df-82ca-938a564fc977'), ('dha', '8b16fab2-7df4-442e-adf7-4275c75bc2cd');
create or replace function pg_temp.co(c text) returns uuid language sql as $$ select id from public.tenants where company_kind = c $$;
-- signed in as somebody in a company; back() is the database owner again
create or replace function pg_temp.be(w text, c text default 'kinetic') returns void language plpgsql as $$ declare u uuid; t uuid; begin
  perform set_config('role', 'postgres', true); select id into u from people_ where who = w; t := pg_temp.co(c);
  update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); end $$;
create or replace function pg_temp.no(q text, part text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then
    if sqlerrm ilike '%' || part || '%' then raise notice 'PASS refused: %', left(sqlerrm, 150); return; end if; raise exception 'FAIL wrong refusal for [%]: %', q, sqlerrm; end;
  raise exception 'FAIL not refused: %', q; end $$;
create or replace function pg_temp.eq(what text, got anyelement, want anyelement) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception 'FAIL %: got %, wanted %', what, got, want; end if; raise notice 'PASS %: %', what, left(got::text, 90); end $$;
create or replace function pg_temp.yes(what text, got boolean) returns void language plpgsql as $$ begin
  if got is distinct from true then raise exception 'FAIL %', what; end if; raise notice 'PASS %', what; end $$;
insert into storage.buckets (id, name) values ('ff-doc-files', 'ff-doc-files'), ('booking-documents', 'booking-documents'), ('issued-invoices', 'issued-invoices') on conflict do nothing;
-- a file that "arrived" in the store
create or replace function pg_temp.file(p text, tag text default null, bytes int default 1000) returns text language plpgsql security definer as $$ begin
  insert into storage.objects (bucket_id, name, metadata) values ('ff-doc-files', p, jsonb_build_object('eTag', coalesce(tag, md5(p)), 'size', bytes, 'mimetype', 'application/pdf')); return p; end $$;
create or replace function pg_temp.switch(k text, onn boolean) returns void language sql security definer as $$ update public.kl_settings set value = to_jsonb(onn) where key = k and tenant_id = pg_temp.co('kinetic') $$;
-- the switches of this package, all on
update public.kl_settings set value = 'true' where tenant_id = pg_temp.co('kinetic') and key in ('purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check');
create temp table k_ (name text primary key, id uuid, v text); grant all on k_ to public;
create or replace function pg_temp.id(n text) returns uuid language sql as $$ select id from k_ where name = n $$;
create or replace function pg_temp.keep(n text, i uuid, x text default null) returns uuid language sql as $$ insert into k_ values (n, i, x) on conflict (name) do update set id = excluded.id, v = excluded.v returning id $$;
