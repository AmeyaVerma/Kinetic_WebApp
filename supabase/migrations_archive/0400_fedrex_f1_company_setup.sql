-- 0400  Fedrex F1: the third company (CFS business). ADDITIVE ONLY.
-- Touches shared objects in two harmless ways, both proven identical for RKS and Kinetic in a rolled-back before/after:
--   * access_catalogue.company check also allows 'fedrex' (widening);
--   * is_member_of_any() no longer counts a Fedrex-only membership (shared masters stay RKS/Kinetic only). Nobody is in Fedrex yet, so every answer is unchanged.
-- Everything else is new: is_fedrex_tenant, cfs_ok, cfs_wire, cfs_partners, cfs_config, cfs_people_to_invite, cfs_access_presets, cfs_* access RPCs,
-- the `cfs.*` keys, the Fedrex tenant row and its (empty) company_settings row. Company paper numbers are NOT in this file (typed into settings by hand).

alter table public.access_catalogue drop constraint if exists access_catalogue_company_check;
alter table public.access_catalogue add constraint access_catalogue_company_check check (company in ('rks', 'kinetic', 'both', 'fedrex'));

create or replace function public.is_fedrex_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.tenants t where t.id = p_tenant and t.name ilike 'fedrex%')
$$;
revoke all on function public.is_fedrex_tenant(uuid) from public, anon;
grant execute on function public.is_fedrex_tenant(uuid) to authenticated, service_role;

create or replace function public.is_member_of_any() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m where m.user_id = auth.uid() and not public.is_fedrex_tenant(m.tenant_id))
$$;

-- The tenant row. ticks_on so every access check is answered by ticks.
insert into public.tenants (name, ticks_on) select 'Fedrex Terminals', true where not exists (select 1 from public.tenants where name ilike 'fedrex%');
insert into public.company_settings (tenant_id, legal_name, corporate_address, gst_address, state, state_code, invoice_series)
select t.id, 'Fedrex Terminals',
  'Crescent Business Square, Office No. 1009, 10th floor, opp. Gundecha Enclave, Kherani Road, Saki Naka, Mumbai 400076',
  'A-304, Pratik Harmony, Plot No. 35, Sector 20, Kalamboli, Navi Mumbai, Raigad, Maharashtra 410218',
  'Maharashtra', '27', 'FTM'
from public.tenants t where t.name ilike 'fedrex%' and not exists (select 1 from public.company_settings c where c.tenant_id = t.id);

-- Row rule: the row is the caller's company, that company is Fedrex, and the caller holds the tick.
create or replace function public.cfs_ok(p_tenant uuid, p_key text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select p_tenant = public.auth_tenant_id() and public.is_fedrex_tenant(p_tenant) and public.can(p_key)
$$;
revoke all on function public.cfs_ok(uuid, text) from public, anon;
grant execute on function public.cfs_ok(uuid, text) to authenticated;

-- Wire a cfs_ table: RLS on, read by <key>.view, write by <key>.use, no delete, audit trigger. (Server helper; clients cannot call it.)
create or replace function public.cfs_wire(p_table text, p_key text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  execute format('alter table public.%I enable row level security', p_table);
  execute format('revoke all on public.%I from anon, public', p_table);
  execute format('grant select, insert, update on public.%I to authenticated', p_table);
  execute format('drop policy if exists "cfs read" on public.%I', p_table);
  execute format('drop policy if exists "cfs insert" on public.%I', p_table);
  execute format('drop policy if exists "cfs update" on public.%I', p_table);
  execute format('create policy "cfs read" on public.%I for select to authenticated using (public.cfs_ok(tenant_id, %L))', p_table, p_key || '.view');
  execute format('create policy "cfs insert" on public.%I for insert to authenticated with check (public.cfs_ok(tenant_id, %L))', p_table, p_key || '.use');
  execute format('create policy "cfs update" on public.%I for update to authenticated using (public.cfs_ok(tenant_id, %L)) with check (public.cfs_ok(tenant_id, %L))', p_table, p_key || '.use', p_key || '.use');
  execute format('drop trigger if exists %I on public.%I', p_table || '_audit', p_table);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', p_table || '_audit', p_table);
end $$;
revoke all on function public.cfs_wire(text, text) from public, anon, authenticated;

-- ------------------------------------------------------------------ the cfs.* keys
create temp table _k (key text, page text, label text, sort int) on commit drop;
insert into _k values
 ('cfs.home.view','Home','Home page: see',1),
 ('cfs.jo.view','Job orders','Job orders: see',10),('cfs.jo.use','Job orders','Job orders: create and edit',11),
 ('cfs.jo.change_type.use','Job orders','Change a job order type (with reason)',12),
 ('cfs.jo.mail.use','Job orders','Send the job order to the CFS',13),
 ('cfs.jo.hold.use','Job orders','Put a job order on hold or release it',14),
 ('cfs.pipeline.view','Yard','Pipeline (pending): see',20),
 ('cfs.port.view','Yard','Port pendency: see',21),('cfs.port.use','Yard','Port pendency: record port-in date',22),
 ('cfs.incfs.view','Yard','In CFS: see',23),('cfs.incfs.use','Yard','In CFS: record CFS IN date',24),
 ('cfs.docs.view','Yard','Delivery documents: see',25),('cfs.docs.use','Yard','Delivery documents: tick',26),
 ('cfs.customs.view','Yard','Customs status: see',27),('cfs.customs.use','Yard','Customs status: tick examination and scanning',28),
 ('cfs.noc.view','Delivery','NOC for gate pass: see',30),('cfs.noc.use','Delivery','NOC for gate pass: create and edit',31),
 ('cfs.out.view','Delivery','CFS OUT: see',32),('cfs.out.use','Delivery','CFS OUT: record',33),
 ('cfs.out.override.use','Delivery','CFS OUT: override missing steps with a reason',34),
 ('cfs.reports.view','Reports','Reports: see',40),('cfs.reports.use','Reports','Reports: export to Excel and PDF',41),
 ('cfs.reports.revenue.view','Reports','Customer reports: revenue columns',42),
 ('cfs.unbilled.view','Reports','Unbilled cargo list',43),
 ('cfs.masters.view','Setup','Masters (items, vendors, customers, lists): see',50),('cfs.masters.use','Setup','Masters: refresh from Zoho',51),
 ('cfs.tariffs.view','Setup','Tariffs: see (money)',52),('cfs.tariffs.use','Setup','Tariffs: create versions and edit (money)',53),
 ('cfs.invoices.view','Billing','Sales invoices: see (money)',60),('cfs.invoices.use','Billing','Sales invoices: create, edit, final (money)',61),
 ('cfs.bills.view','Billing','Purchase bills: see (money)',62),('cfs.bills.use','Billing','Purchase bills: enter (money)',63),
 ('cfs.notes.view','Billing','Credit and debit notes: see (money)',64),('cfs.notes.use','Billing','Credit and debit notes: raise (money)',65),
 ('cfs.margin.view','Billing','Margin per container (Admin)',66),
 ('cfs.approvals.view','Setup','Approvals: see',70),('cfs.approvals.use','Setup','Approvals: decide',71),
 ('cfs.bank.view','Setup','Bank (view only, money)',72),('cfs.bank.use','Setup','Bank: approve match suggestions (money)',73),
 ('cfs.zoho.view','Setup','Zoho connection: see',74),('cfs.zoho.use','Setup','Zoho connection: change (Admin)',75),
 ('cfs.settings.view','Setup','Company settings: see',76),('cfs.settings.use','Setup','Company settings: change',77),
 ('cfs.readiness.view','Setup','Go-live readiness: see',78);

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
select k.key, 'fedrex', k.page, k.label, case when k.key like '%.view' then 'view' else 'use' end,
       case when k.key like '%.use' then (case when exists (select 1 from _k v where v.key = regexp_replace(k.key, '\.use$', '.view')) then regexp_replace(k.key, '\.use$', '.view')
            when k.key like 'cfs.jo.%' then 'cfs.jo.view' when k.key = 'cfs.out.override.use' then 'cfs.out.view' end) end,
       2000 + k.sort
  from _k k order by (k.key like '%.use'), k.sort
on conflict (key) do nothing;
-- keys without a legacy rule would make access_old raise for RKS/Kinetic; '-' = does not exist there
insert into public.access_legacy_rules (key, rks, kin) select key, '-', '-' from _k on conflict (key) do nothing;

-- ------------------------------------------------------------------ CFS partners, settings, people to invite, presets
create table if not exists public.cfs_partners (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  code text not null, name text not null, operator text, address text, edi_code text, noc_note text,
  mail_to text[] not null default '{}', mail_cc text[] not null default '{}', active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, code)
);
create table if not exists public.cfs_config (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  key text not null, value text, note text, updated_at timestamptz not null default now(),
  unique (tenant_id, key)
);
create table if not exists public.cfs_people_to_invite (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  name text not null, preset text not null, phone text, email text, is_admin boolean not null default false, note text,
  unique (tenant_id, name)
);
create table if not exists public.cfs_access_presets (preset text not null, key text not null references public.access_catalogue(key), primary key (preset, key));
alter table public.cfs_access_presets enable row level security;
revoke all on public.cfs_access_presets from anon, public;
grant select on public.cfs_access_presets to authenticated;
drop policy if exists "staff read presets" on public.cfs_access_presets;
create policy "staff read presets" on public.cfs_access_presets for select to authenticated using (public.is_fedrex_tenant(public.auth_tenant_id()));

select public.cfs_wire('cfs_partners', 'cfs.settings');
select public.cfs_wire('cfs_config', 'cfs.settings');
-- every Fedrex member may READ partners and settings (mail recipients, switches, series); only cfs.settings.use may write. Secrets are not kept here (see cfs_private in 0404).
drop policy if exists "cfs read" on public.cfs_partners;
create policy "cfs read" on public.cfs_partners for select to authenticated using (tenant_id = public.auth_tenant_id() and public.is_fedrex_tenant(tenant_id));
drop policy if exists "cfs read" on public.cfs_config;
create policy "cfs read" on public.cfs_config for select to authenticated using (tenant_id = public.auth_tenant_id() and public.is_fedrex_tenant(tenant_id));
select public.cfs_wire('cfs_people_to_invite', 'cfs.settings');

do $$
declare t uuid := (select id from public.tenants where name ilike 'fedrex%' limit 1);
        cc text[] := array['capt.khurana@fedrexterminals.com','sales@fedrexterminals.in','doc@fedrexterminals.in','accounts@fedrexterminals.in'];
begin
  insert into public.cfs_partners (tenant_id, code, name, operator, address, edi_code, noc_note, mail_to, mail_cc) values
   (t, 'MSWC', 'MSWC CFS', 'Maharashtra State Warehousing Corporation', 'Plot No. 89, Sector 1, D Node, Nhava Sheva, Navi Mumbai 400707', 'INNSA1MSW1',
    'Loaded Out Gate Pass (renamed NOC for gate pass), format IMPL/MSWC/2026-27/nnnnn',
    array['jomswc@gmail.com','cfs@mswc.in','mswccfs@gmail.com','manager@mswc.in','archana.potdar@mswc.in'], cc),
   (t, 'DRT', 'DRT CFS', 'Container Corporation of India (CONCOR), Dronagiri Rail Terminal', 'Plot Nos. 33, 34 and 35, Sector 2, near Paghote Village, Navi Mumbai 400707', null,
    'DRT NOC format: sample still needed from Siddharth',
    array['drtcounterbill@gmail.com','drt.accounts@concorindia.com','prakashb@concorindia.com','dronagiricfs@gmail.com'], cc)
  on conflict (tenant_id, code) do nothing;
  insert into public.cfs_config (tenant_id, key, value, note) values
   (t, 'mail_sending', 'off', 'Sending stays off until Ameya turns it on. While off, a test send goes only to test_mail_to.'),
   (t, 'test_mail_to', '', 'Test address for test sends'),
   (t, 'mail_from', 'doc@fedrexterminals.in', 'Sender shown in the mail log (not connected)'),
   (t, 'port_pendency_red_days', '3', 'Port pendency shows red after this many days'),
   (t, 'free_days_alert_days', '3', 'Free days ending alert'),
   (t, 'long_outstanding_days', '14', 'Long outstanding after this many days'),
   (t, 'pipeline_days_ahead', '7', 'Arriving-this-week window'),
   (t, 'zoho_switch', 'off', 'Zoho push and match switch; stays off'),
   (t, 'udyam_no', '', 'Udyam number (typed in settings)'),
   (t, 'bank_name', 'ICICI Bank', 'Beneficiary Fedrex Terminals; account number typed in settings')
  on conflict (tenant_id, key) do nothing;
  insert into public.cfs_people_to_invite (tenant_id, name, preset, phone, email, is_admin, note) values
   (t, 'Prafful Thakur', 'Documentation + Accounts', null, null, false, 'To invite later. Not created.'),
   (t, 'Akshay Mokal', 'Operations + Accounts', null, null, false, 'To invite later. Not created.'),
   (t, 'Sandesh Dapolkar', 'Documentation + Accounts + Operations', '+91 88 797 04560', 'accounts@fedrexterminals.in', true, 'Admin (2FA). To invite later. Not created.'),
   (t, 'Capt. Khurana', 'Admin', null, 'capt.khurana@fedrexterminals.com', true, 'Admin (2FA). To invite later. Not created.')
  on conflict (tenant_id, name) do nothing;
end $$;

-- presets (ticks, not roles). Money keys only in Accounts (Admin holds everything).
insert into public.cfs_access_presets (preset, key)
select p.preset, k.key from (values
 ('Operations', 'cfs.home.view'),('Operations','cfs.jo.view'),('Operations','cfs.jo.use'),('Operations','cfs.jo.hold.use'),('Operations','cfs.pipeline.view'),('Operations','cfs.port.view'),('Operations','cfs.port.use'),
 ('Operations','cfs.incfs.view'),('Operations','cfs.incfs.use'),('Operations','cfs.docs.view'),('Operations','cfs.docs.use'),('Operations','cfs.customs.view'),('Operations','cfs.customs.use'),
 ('Operations','cfs.noc.view'),('Operations','cfs.noc.use'),('Operations','cfs.out.view'),('Operations','cfs.out.use'),('Operations','cfs.reports.view'),('Operations','cfs.reports.use'),('Operations','cfs.approvals.view'),
 ('Documentation','cfs.home.view'),('Documentation','cfs.jo.view'),('Documentation','cfs.jo.use'),('Documentation','cfs.jo.change_type.use'),('Documentation','cfs.jo.mail.use'),('Documentation','cfs.pipeline.view'),
 ('Documentation','cfs.docs.view'),('Documentation','cfs.docs.use'),('Documentation','cfs.customs.view'),('Documentation','cfs.customs.use'),('Documentation','cfs.noc.view'),('Documentation','cfs.noc.use'),
 ('Documentation','cfs.reports.view'),('Documentation','cfs.reports.use'),('Documentation','cfs.masters.view'),('Documentation','cfs.approvals.view'),
 ('Accounts','cfs.home.view'),('Accounts','cfs.jo.view'),('Accounts','cfs.incfs.view'),('Accounts','cfs.customs.view'),('Accounts','cfs.out.view'),('Accounts','cfs.reports.view'),('Accounts','cfs.reports.use'),('Accounts','cfs.reports.revenue.view'),
 ('Accounts','cfs.unbilled.view'),('Accounts','cfs.masters.view'),('Accounts','cfs.tariffs.view'),('Accounts','cfs.tariffs.use'),('Accounts','cfs.invoices.view'),('Accounts','cfs.invoices.use'),('Accounts','cfs.bills.view'),('Accounts','cfs.bills.use'),
 ('Accounts','cfs.notes.view'),('Accounts','cfs.notes.use'),('Accounts','cfs.bank.view'),('Accounts','cfs.bank.use'),('Accounts','cfs.approvals.view'),
 ('Management','cfs.home.view'),('Management','cfs.jo.view'),('Management','cfs.pipeline.view'),('Management','cfs.port.view'),('Management','cfs.incfs.view'),('Management','cfs.customs.view'),('Management','cfs.out.view'),('Management','cfs.noc.view'),('Management','cfs.docs.view'),
 ('Management','cfs.reports.view'),('Management','cfs.reports.use'),('Management','cfs.approvals.view'),('Management','cfs.masters.view')
) p(preset, key) join public.access_catalogue k on k.key = p.key on conflict do nothing;

-- ------------------------------------------------------------------ Fedrex's own access RPCs (Admin only; the shared Users & Roles functions are not touched)
create or replace function public.cfs_person_grants(p_user uuid)
returns table(key text, page text, label text, kind text, requires text, sort integer, granted boolean, set_by text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if not public.is_fedrex_tenant(v_ten) then raise exception 'Fedrex only.' using errcode = 'insufficient_privilege'; end if;
  perform public.access_admin_check(p_user);
  return query select c.key, c.page, c.label, c.kind, c.requires, c.sort, (g.key is not null), g.granted_by
    from public.access_catalogue c left join public.access_grants g on g.tenant_id = v_ten and g.user_id = p_user and g.key = c.key
   where c.company = 'fedrex' order by c.sort;
end $$;

create or replace function public.cfs_set_grant(p_user uuid, p_key text, p_on boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); c record; v_me text;
begin
  if not public.is_fedrex_tenant(v_ten) then raise exception 'Fedrex only.' using errcode = 'insufficient_privilege'; end if;
  perform public.access_admin_check(p_user);
  select * into c from public.access_catalogue where key = p_key and company = 'fedrex';
  if not found then raise exception 'Unknown permission %.', p_key using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_on then
    if c.requires is not null and not exists (select 1 from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key = c.requires) then
      raise exception 'Tick the View first.' using errcode = 'restrict_violation';
    end if;
    insert into public.access_grants (tenant_id, user_id, key, granted_by) values (v_ten, p_user, p_key, 'Admin ' || coalesce(v_me, '?')) on conflict do nothing;
  else
    delete from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key in (select k.key from public.access_catalogue k where k.key = p_key or k.requires = p_key);
  end if;
end $$;

create or replace function public.cfs_apply_preset(p_user uuid, p_presets text[]) returns int
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; n int;
begin
  if not public.is_fedrex_tenant(v_ten) then raise exception 'Fedrex only.' using errcode = 'insufficient_privilege'; end if;
  perform public.access_admin_check(p_user);
  select name into v_me from public.profiles where id = auth.uid();
  delete from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key in (select key from public.access_catalogue where company = 'fedrex');
  insert into public.access_grants (tenant_id, user_id, key, granted_by)
    select distinct v_ten, p_user, p.key, 'Admin ' || coalesce(v_me, '?') || ' (preset ' || array_to_string(p_presets, ' + ') || ')' from public.cfs_access_presets p where p.preset = any (p_presets);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.cfs_people() returns table(user_id uuid, name text, email text, role text, grants int)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if not public.is_fedrex_tenant(v_ten) or public.auth_role() <> 'admin' then raise exception 'Only a Fedrex Admin.' using errcode = 'insufficient_privilege'; end if;
  return query select m.user_id, p.name, p.email, m.role, (select count(*)::int from public.access_grants g where g.tenant_id = v_ten and g.user_id = m.user_id)
    from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = v_ten order by p.name;
end $$;

do $$ declare f text; begin
  foreach f in array array['cfs_person_grants(uuid)','cfs_set_grant(uuid,text,boolean)','cfs_apply_preset(uuid,text[])','cfs_people()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
