#!/usr/bin/env bash
# SQL 4039 against a throwaway database on a local Postgres (PGHOST/PGPORT/PGUSER as usual), with stand-ins for save_invoice and rks_new_booking. Run from the repo root.
set -euo pipefail
db="save_once_test_$$"
psql -v ON_ERROR_STOP=1 -qc "create database $db" postgres
trap 'psql -qc "drop database if exists $db" postgres' EXIT
q() { psql -v ON_ERROR_STOP=1 -q -X -d "$db" "$@"; }
q <<'S'
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema auth; grant usage on schema auth to authenticated; create extension if not exists pgcrypto;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create function public.auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.co', true), '')::uuid $$;
create table public.tenants (id uuid primary key); insert into public.tenants values ('00000000-0000-4000-8000-0000000000a1'), ('00000000-0000-4000-8000-0000000000a2');
create table public._functions_before (migration int, signature text, body text);
create table public.invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid default public.auth_tenant_id(), saved_at timestamptz, deleted_at timestamptz, note text);
create table public.ff_shipments (id uuid primary key default gen_random_uuid(), tenant_id uuid default public.auth_tenant_id(), ref text);
create sequence public.n; grant all on all tables in schema public to authenticated; grant all on sequence public.n to authenticated;
-- the same rule as the real one: a new row without an id; "somebody else" when the time it was opened at is not the time of the last save
create function public.save_invoice(p jsonb) returns uuid language plpgsql as $$ declare r public.invoices%rowtype; begin
  if nullif(p ->> 'id', '') is null then insert into public.invoices (saved_at, note) values (clock_timestamp(), p ->> 'note') returning * into r; return r.id; end if;
  select * into r from public.invoices where id = (p ->> 'id')::uuid;
  if r.saved_at is distinct from (p ->> 'expected_saved_at')::timestamptz then raise exception 'Somebody else saved this invoice after you opened it.'; end if;
  update public.invoices set saved_at = clock_timestamp(), note = p ->> 'note' where id = r.id; return r.id; end $$;
create function public.rks_new_booking(p_row jsonb, p_more jsonb) returns table (id uuid, ref text) language plpgsql as $$ begin
  return query insert into public.ff_shipments (ref) values ('TEST-' || nextval('public.n')) returning ff_shipments.id, ff_shipments.ref; end $$;
S
f=supabase/migrations/4039_save_once.sql; u=supabase/migrations/4039_undo.sql
q -1 -f $f >/dev/null
if q -1 -f $f >/dev/null 2>&1; then echo "FAIL a second run was not refused"; exit 1; fi
q -1 -f $u >/dev/null
if q -1 -f $u >/dev/null 2>&1; then echo "FAIL a second undo was not refused"; exit 1; fi
q -1 -f $f >/dev/null
out=$(q -At 2>&1 <<'S'
set t.co = '00000000-0000-4000-8000-0000000000a1'; set t.uid = '00000000-0000-4000-8000-0000000000b1'; set role authenticated;
create temp table s (a uuid, b uuid, t1 timestamptz, t2 timestamptz);
do $$ declare k uuid := gen_random_uuid(); a uuid; b uuid; t timestamptz; r record; r2 record; begin
  a := public.save_invoice_once('{"note":"one"}', k); b := public.save_invoice_once('{"note":"one"}', k);
  assert a = b and (select count(*) from public.invoices) = 1, 'the same content twice must be one invoice';
  b := public.save_invoice_once('{"note":"two"}', k);
  assert a = b and (select count(*) from public.invoices) = 1 and (select note from public.invoices) = 'two', 'changed content goes on the same invoice';
  -- an existing draft: the answer of the first save was lost, so the form still sends the time it opened with
  select saved_at into t from public.invoices; k := gen_random_uuid();
  perform public.save_invoice_once(jsonb_build_object('id', a, 'expected_saved_at', t, 'note', 'three'), k);
  perform public.save_invoice_once(jsonb_build_object('id', a, 'expected_saved_at', t, 'note', 'three'), k);
  perform public.save_invoice_once(jsonb_build_object('id', a, 'expected_saved_at', t, 'note', 'four'), k);
  assert (select note from public.invoices) = 'four', 'own save is not somebody else';
  -- somebody else did save in between
  update public.invoices set saved_at = clock_timestamp(), note = 'other';
  begin perform public.save_invoice_once(jsonb_build_object('id', a, 'expected_saved_at', t, 'note', 'five'), k); assert false, 'must be refused';
  exception when raise_exception then null; end;
  assert (select note from public.invoices) = 'other', 'the other person''s save stays';
  -- another form is another invoice, and no key is the old save
  assert public.save_invoice_once('{"note":"one"}', gen_random_uuid()) <> a and public.save_invoice_once('{"note":"one"}', null) <> a, 'another form makes its own';
  k := gen_random_uuid();
  select * into r from public.rks_new_booking_once('{}', '{}', k); select * into r2 from public.rks_new_booking_once('{}', '{}', k);
  assert not r.again and r2.again and r.id = r2.id and r.ref = r2.ref and (select count(*) from public.ff_shipments) = 1, 'one booking';
  -- another company, or another person, does not see this form
  perform set_config('t.co', '00000000-0000-4000-8000-0000000000a2', false); assert (select count(*) from public.form_saves) = 0, 'other company';
  perform set_config('t.co', '00000000-0000-4000-8000-0000000000a1', false); perform set_config('t.uid', '00000000-0000-4000-8000-0000000000b2', false); assert (select count(*) from public.form_saves) = 0, 'other person';
  raise notice 'save-once ok'; end $$;
S
) || { echo "$out"; exit 1; }
echo "$out" | grep -q "save-once ok" || { echo "$out"; exit 1; }
echo "save once in the database (SQL 4039): passed"
