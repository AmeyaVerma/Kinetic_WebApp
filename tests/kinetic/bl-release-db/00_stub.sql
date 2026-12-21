create extension if not exists pgcrypto;
do $$ begin create role anon; exception when others then null; end $$; do $$ begin create role authenticated; exception when others then null; end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create table tenants (id uuid primary key, name text);
create table kl_settings (tenant_id uuid, key text, value jsonb);
create table profiles (id uuid primary key, name text, tenant_id uuid);
create table agents (id uuid primary key, name text);
create table bookings (id uuid primary key default gen_random_uuid(), tenant_id uuid, booking_ref text, module text, direction text, cross_trade boolean,
  booking_party_name text, shipper text, consignee text, pol text, pod text, vessel_name text, voyage_no text, etd timestamptz, eta timestamptz,
  pod_agent_id uuid, cancelled boolean, voided boolean);
create table bls (id uuid primary key default gen_random_uuid(), tenant_id uuid, booking_id uuid references bookings(id), role text, bl_type text,
  bl_number text, status text, lifecycle text, issued_at timestamptz);
create table invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid, booking_id uuid, ff_shipment_id uuid, type text, doc_kind text, status text,
  made_in_erp boolean default true, erp_ref text, zoho_invoice_number text, grand_total numeric, currency text, paid_at timestamptz, zoho_status text,
  deleted_at timestamptz, is_test boolean default false);
create table release_overrides (id uuid primary key default gen_random_uuid(), tenant_id uuid, booking_id uuid, ff_shipment_id uuid, reason text, approved_by text, approved_at timestamptz default now());
create table approvals (id uuid primary key default gen_random_uuid(), tenant_id uuid, entity_type text, entity_id text, booking_id uuid, entity_ref text, summary text, requested_by text, status text, payload jsonb);
create table kl_delivery_orders (id uuid primary key default gen_random_uuid(), booking_id uuid, do_no text, voided_at timestamptz);
create table kl_do_checks (booking_id uuid primary key, tenant_id uuid, hbl_surrendered_at timestamptz, line_do_received_at timestamptz, ooc_at timestamptz);
create table audit_log (tenant_id uuid, table_name text, record_id uuid, action text, actor_id uuid, actor_role text, old_data jsonb, new_data jsonb, device text);
create function auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.tenant', true), '')::uuid $$;
create function auth_role() returns text language sql stable as $$ select 'admin' $$;
create function default_tenant_id() returns uuid language sql stable as $$ select null::uuid $$;
create function is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('t.admin', true), 'false')::boolean $$;
create function can(p text) returns boolean language sql stable as $$ select coalesce(current_setting('t.can', true), '') like '%' || p || '%' $$;
create function can_write_documents() returns boolean language sql stable as $$ select is_admin() or can('kb.documents.use') $$;
create function can_read_nvocc() returns boolean language sql stable as $$ select true $$;
create function kl_tenant(p_tenant uuid) returns boolean language sql stable as $$ select coalesce((select (s.value)::text = 'true' from kl_settings s where s.tenant_id = p_tenant and s.key = 'kinetic_rules'), false) $$;
create function kl_on() returns boolean language sql stable as $$ select kl_tenant(auth_tenant_id()) $$;
create function is_rks_tenant(p_tenant uuid) returns boolean language sql stable as $$ select exists (select 1 from tenants t where t.id = p_tenant and t.name ilike 'rks%') $$;
create function unpaid_release_invoices(p_booking uuid, p_ff uuid) returns table (id uuid, erp_ref text, zoho_invoice_number text, total numeric, currency text) language sql stable as $$
  select i.id, i.erp_ref, i.zoho_invoice_number, i.grand_total, i.currency from invoices i
   where i.tenant_id = auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and (i.deleted_at is null or not is_rks_tenant(i.tenant_id))
     and coalesce(i.status, '') not in ('Cancelled', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid'
     and ((p_booking is not null and i.booking_id = p_booking) or (p_ff is not null and i.ff_shipment_id = p_ff)) $$;
create function release_blocked_reason(p_booking uuid, p_ff uuid) returns text language plpgsql stable as $fn$
declare n integer; begin
  if exists (select 1 from release_overrides o where o.tenant_id = auth_tenant_id() and ((p_booking is not null and o.booking_id = p_booking) or (p_ff is not null and o.ff_shipment_id = p_ff))) then return null; end if;
  select count(*) into n from unpaid_release_invoices(p_booking, p_ff);
  if n > 0 then return n || ' invoice(s) are not paid in Zoho yet.'; end if; return null; end $fn$;
create function audit_row_change() returns trigger language plpgsql as $$ begin
  insert into audit_log (tenant_id, table_name, action, new_data) values (coalesce((to_jsonb(new) ->> 'tenant_id')::uuid, (to_jsonb(old) ->> 'tenant_id')::uuid), TG_TABLE_NAME, TG_OP, to_jsonb(new));
  return coalesce(new, old); end $$;
-- the old 1006 guard, so 2460 replaces something
create function kl_guard_bl_release() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger kl_guard_bl_release before update of status on bls for each row execute function kl_guard_bl_release();
insert into tenants values ('11111111-1111-1111-1111-111111111111','Kinetic Line'),('22222222-2222-2222-2222-222222222222','RKS Global Logistics');
insert into kl_settings values ('11111111-1111-1111-1111-111111111111','kinetic_rules','true');
insert into profiles values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Test Admin','11111111-1111-1111-1111-111111111111');
insert into agents values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','GULF AGENT LLC');
