-- what the RKS files 1550 (no-dues), 3580 (office expenses) and 4070 (tax rate) stand on, as small as it can be, so 3923 can open them for Fedrex on this throwaway database
alter table storage.buckets add column if not exists file_size_limit bigint, add column if not exists allowed_mime_types text[];
create table public.access_items (key text, company_id uuid, label text, page text, kind text, admin_only boolean, money boolean, needs text, sort int, primary key (company_id, key));
create table public.alert_log (kind text, key text, primary key (kind, key));
create table public.parties (id uuid primary key, tenant_id uuid, legal_name text, display_name text, merged_into uuid);
create table public.invoices (id uuid, tenant_id uuid, type text, doc_kind text, invoice_date date, party_id uuid, party_name text, locked_at timestamptz, deleted_at timestamptz, cancelled_at timestamptz, is_test boolean, status text);
create table public.vendor_bills (id uuid, tenant_id uuid, bill_date date, created_at timestamptz, vendor_agent_id uuid, vendor_line_id uuid, vendor_name text, status text);
create table public.agents (id uuid, tenant_id uuid, party_id uuid, name text); create table public.lines (id uuid, tenant_id uuid, name text); create table public.vendors (id uuid, tenant_id uuid, name text);
create table public.ff_vendor_lines (id uuid, vendor_id text, vendor_name text);
create function public._rks_tenant(p uuid) returns boolean language sql stable security definer set search_path to public as $$ select exists (select 1 from public.tenants t where t.id = p and t.company_kind = 'rks') $$;
create function public.is_rks_tenant(p uuid) returns boolean language sql stable as $$ select public._rks_tenant(p) $$;
create function public._rks_pay_rules(p uuid) returns boolean language sql stable as $$ select public._rks_tenant(p) $$;
create function public.kl_money_key(k text) returns boolean language sql immutable as $$ select k like 'fin.%' and k not in ('fin.no_dues', 'x') $$;
create function public.rks_alerts() returns text language sql as $$ select 'no_dues_chase'::text $$; -- "already chases": 1550 leaves it alone
create schema if not exists cron;
create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ select 1::bigint $$; create function cron.unschedule(a text) returns boolean language sql as $$ select true $$;
