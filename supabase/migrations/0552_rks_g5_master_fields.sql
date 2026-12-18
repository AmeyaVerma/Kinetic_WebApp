-- 0552 (RKS audit G5): master fields. WRITTEN AND PROVED, NOT APPLIED to live. Screens for these fields are NOT built yet.
-- Lines: local agent contact, phone, email, tracking URL template with <BL_NO>, credit days (website already exists).
-- Agents: GST number, contact person, phone, email, rate validity date (country and short code already exist).
-- Vessels: tracking URL, current voyage (service_name already exists). Ports: one row per code per company (no duplicate on RKS today).
alter table public.lines add column if not exists local_agent_name text, add column if not exists local_agent_phone text, add column if not exists local_agent_email text,
  add column if not exists tracking_url_template text, add column if not exists credit_days integer check (credit_days is null or credit_days between 0 and 365);
alter table public.agents add column if not exists gst_no text, add column if not exists contact_person text, add column if not exists phone text, add column if not exists email text, add column if not exists rate_valid_until date;
alter table public.vessels add column if not exists tracking_url text, add column if not exists current_voyage text;
create unique index if not exists sea_ports_code_per_tenant_uq on public.sea_ports (tenant_id, upper(code)) where coalesce(code, '') <> '';
