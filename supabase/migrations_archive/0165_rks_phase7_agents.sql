-- RKS Phase 7: the Agents tab like the Customers tab, plus BUG-023 and BUG-024.
-- Everything here is RKS-only in effect: the restrictive policies and triggers look at the company, and Kinetic's agents screen is untouched.

create or replace function public.is_rks_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.tenants t where t.id = p_tenant and t.name ilike 'rks%')
$$;
revoke all on function public.is_rks_tenant(uuid) from public, anon;
grant execute on function public.is_rks_tenant(uuid) to authenticated;

------------------------------------------------------------ the agent's own details (General tab)
alter table public.agents
  add column if not exists legal_name text,
  add column if not exists city text,
  add column if not exists address text,
  add column if not exists website text,
  add column if not exists network text,
  add column if not exists notes text;

-- RKS agents were all filed as Inactive by the column default; they are working agents. (Needs review is a separate flag.)
update public.agents set status = 'Active' where status = 'Inactive' and public.is_rks_tenant(tenant_id);

------------------------------------------------------------ who may change agents, contacts and documents in RKS
-- Edit is Admin and Documentation; Ops and Sales read only. A new agent can still be proposed from a booking by Ops, Sales and Documentation (insert is not restricted:
-- the master-change rule turns a non-Admin insert into a pending approval). RESTRICTIVE policies below apply to RKS rows only; Kinetic keeps its own rule.
drop policy if exists "rks agents writers" on public.agents;
drop policy if exists "rks agents update" on public.agents;
create policy "rks agents update" on public.agents as restrictive for update
  using (not public.is_rks_tenant(tenant_id) or (select public.auth_role()) in ('admin', 'documentation'))
  with check (not public.is_rks_tenant(tenant_id) or (select public.auth_role()) in ('admin', 'documentation'));
drop policy if exists "rks agents delete admin" on public.agents;
create policy "rks agents delete admin" on public.agents as restrictive for delete
  using (not public.is_rks_tenant(tenant_id) or (select public.auth_role()) = 'admin');

drop policy if exists "rks agent contacts writers" on public.agent_contacts;
drop policy if exists "rks agent contacts insert" on public.agent_contacts;
drop policy if exists "rks agent contacts update" on public.agent_contacts;
drop policy if exists "rks agent contacts delete" on public.agent_contacts;
create policy "rks agent contacts insert" on public.agent_contacts as restrictive for insert
  with check (exists (select 1 from public.agents a where a.id = agent_id and (not public.is_rks_tenant(a.tenant_id) or (select public.auth_role()) in ('admin', 'documentation'))));
create policy "rks agent contacts update" on public.agent_contacts as restrictive for update
  using (exists (select 1 from public.agents a where a.id = agent_id and (not public.is_rks_tenant(a.tenant_id) or (select public.auth_role()) in ('admin', 'documentation'))))
  with check (exists (select 1 from public.agents a where a.id = agent_id and (not public.is_rks_tenant(a.tenant_id) or (select public.auth_role()) in ('admin', 'documentation'))));
create policy "rks agent contacts delete" on public.agent_contacts as restrictive for delete
  using (exists (select 1 from public.agents a where a.id = agent_id and (not public.is_rks_tenant(a.tenant_id) or (select public.auth_role()) in ('admin', 'documentation'))));

-- In RKS only Admin, Documentation and Ops read an agent's contacts; Finance sees only the invoices of an agent (through agent_invoices below)
drop policy if exists "rks agents readers" on public.agents;
create policy "rks agents readers" on public.agents as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or (select public.auth_role()) in ('admin', 'ops', 'documentation', 'finance', 'sales', 'management'));
drop policy if exists "rks agent contacts readers" on public.agent_contacts;
create policy "rks agent contacts readers" on public.agent_contacts as restrictive for select
  using (exists (select 1 from public.agents a where a.id = agent_id and (not public.is_rks_tenant(a.tenant_id) or (select public.auth_role()) in ('admin', 'ops', 'documentation'))));

-- An agent that a booking uses cannot be deleted: set it Inactive instead.
create or replace function public.refuse_delete_used_agent() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if exists (select 1 from public.ff_shipments s where s.agent_ref = old.id and s.deleted_at is null) then
    raise exception 'This agent is used by a booking. Set it to Inactive instead of deleting it.' using errcode = 'restrict_violation';
  end if;
  return old;
end $fn$;
drop trigger if exists zz_refuse_delete_used_agent on public.agents;
create trigger zz_refuse_delete_used_agent before delete on public.agents for each row execute function public.refuse_delete_used_agent();

------------------------------------------------------------ notes (Activity tab)
create table if not exists public.agent_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete cascade,
  note text not null check (length(trim(note)) > 0),
  by_id uuid default auth.uid(),
  by_name text,
  created_at timestamptz not null default now()
);
create index if not exists agent_notes_agent_idx on public.agent_notes (agent_id, created_at desc);
alter table public.agent_notes enable row level security;
drop policy if exists "read agent notes" on public.agent_notes;
create policy "read agent notes" on public.agent_notes for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'ops', 'documentation'));
drop policy if exists "add agent notes" on public.agent_notes;
create policy "add agent notes" on public.agent_notes for insert
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'ops', 'documentation')
              and exists (select 1 from public.agents a where a.id = agent_id and a.tenant_id = (select public.auth_tenant_id())));
create or replace function public.stamp_agent_note() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin new.by_id := auth.uid(); select name into new.by_name from public.profiles where id = auth.uid(); return new; end $fn$;
drop trigger if exists stamp_agent_note on public.agent_notes;
create trigger stamp_agent_note before insert on public.agent_notes for each row execute function public.stamp_agent_note();

------------------------------------------------------------ documents with versions and a soft delete (Documents tab)
create table if not exists public.agent_doc_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete cascade,
  slot text not null check (slot in ('AGREEMENT', 'KYC', 'CERTIFICATE', 'OTHER')),
  version integer not null,
  file_name text not null,
  content_type text,
  size_bytes bigint,
  storage_path text not null,
  uploaded_by uuid,
  uploaded_by_name text,
  uploaded_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by_name text,
  delete_reason text,
  unique (agent_id, slot, version)
);
alter table public.agent_doc_files enable row level security;
drop policy if exists "read agent doc files" on public.agent_doc_files;
create policy "read agent doc files" on public.agent_doc_files for select
  using (tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (select public.auth_role()) in ('admin', 'ops', 'documentation'));

create or replace function public.add_agent_doc_file(p_agent uuid, p_slot text, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_ver integer; v_me text;
begin
  if public.auth_role() not in ('admin', 'documentation') then
    raise exception 'Only Documentation and Admin can add agent documents.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if split_part(p_path, '/', 1) <> v_ten::text then raise exception 'That file is not in this company''s folder.' using errcode = 'insufficient_privilege'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.agent_doc_files where agent_id = p_agent and slot = p_slot;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.agent_doc_files (tenant_id, agent_id, slot, version, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name)
  values (v_ten, p_agent, p_slot, v_ver, p_name, p_type, p_size, p_path, auth.uid(), v_me);
  return v_ver;
end $fn$;
revoke all on function public.add_agent_doc_file(uuid, text, text, text, bigint, text) from public, anon;
grant execute on function public.add_agent_doc_file(uuid, text, text, text, bigint, text) to authenticated;

create or replace function public.delete_agent_doc_file(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can delete an agent document.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.agent_doc_files set deleted_at = now(), deleted_by_name = v_me, delete_reason = trim(p_reason)
   where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
end $fn$;
revoke all on function public.delete_agent_doc_file(uuid, text) from public, anon;
grant execute on function public.delete_agent_doc_file(uuid, text) to authenticated;

-- (the files live in the same private bucket as booking documents, under <company>/agents/<agent>/...; the existing bucket rules cover upload and read by company)

------------------------------------------------------------ Invoices & bills of an agent: Admin and Finance only, enforced here
create or replace function public.agent_invoices(p_agent uuid) returns table (
  id uuid, doc_kind text, type text, reference text, invoice_date date, booking_ref text, currency text,
  subtotal numeric, tax_total numeric, grand_total numeric, status text, zoho_status text)
language plpgsql stable security definer set search_path to 'public' as $fn$
declare a public.agents%rowtype;
begin
  if public.auth_role() not in ('admin', 'finance') then
    raise exception 'Only Admin and Finance can see an agent''s invoices and bills.' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.agents where agents.id = p_agent and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  return query
    select i.id, i.doc_kind, i.type, coalesce(i.zoho_invoice_number, i.erp_ref, i.invoice_no), i.invoice_date, s.ref, i.currency,
           i.subtotal, i.tax_total, coalesce(i.grand_total, i.total_inr, i.subtotal), i.status, i.zoho_status
      from public.invoices i
      left join public.ff_shipments s on s.id = i.ff_shipment_id
     where i.tenant_id = public.auth_tenant_id() and i.deleted_at is null
       and (lower(trim(coalesce(i.party_name, ''))) = lower(trim(a.name)) or lower(trim(coalesce(i.party_name, ''))) = lower(trim(coalesce(a.legal_name, '#'))))
     order by i.invoice_date desc, i.created_at desc;
end $fn$;
revoke all on function public.agent_invoices(uuid) from public, anon;
grant execute on function public.agent_invoices(uuid) to authenticated;

------------------------------------------------------------ BUG-023: a draft raised on a test booking is a test record too
create or replace function public.inherit_invoice_is_test() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if new.ff_shipment_id is not null and exists (select 1 from public.ff_shipments s where s.id = new.ff_shipment_id and s.is_test) then new.is_test := true; end if;
  if new.booking_id is not null and exists (select 1 from public.bookings b where b.id = new.booking_id and b.is_test) then new.is_test := true; end if;
  return new;
end $fn$;
drop trigger if exists aa_inherit_invoice_is_test on public.invoices;
create trigger aa_inherit_invoice_is_test before insert or update of ff_shipment_id, booking_id on public.invoices for each row execute function public.inherit_invoice_is_test();
update public.invoices i set is_test = true
 where not i.is_test and (exists (select 1 from public.ff_shipments s where s.id = i.ff_shipment_id and s.is_test) or exists (select 1 from public.bookings b where b.id = i.booking_id and b.is_test));

------------------------------------------------------------ BUG-024: compound numbers are hyphenated in the amount in words ("Ninety-Five")
create or replace function public.amount_in_words(p_amount numeric, p_cur text default 'INR') returns text
language plpgsql immutable as $function$
declare
  a numeric := abs(coalesce(p_amount, 0));
  whole bigint := floor(a);
  frac integer := round((a - floor(a)) * 100);
  parts text[] := array[]::text[];
  major text; minor text; s text; v bigint;
begin
  if frac = 100 then whole := whole + 1; frac := 0; end if;
  if p_cur = 'INR' then
    major := 'Rupees'; minor := 'Paise';
    v := whole / 10000000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Crore'); end if;
    v := (whole % 10000000) / 100000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Lakh'); end if;
    v := (whole % 100000) / 1000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Thousand'); end if;
    v := whole % 1000; if v > 0 then parts := parts || public.num_words(v::int); end if;
  else
    major := case p_cur when 'USD' then 'US Dollars' else p_cur end; minor := case p_cur when 'USD' then 'Cents' else 'Subunits' end;
    v := whole / 1000000000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Billion'); end if;
    v := (whole % 1000000000) / 1000000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Million'); end if;
    v := (whole % 1000000) / 1000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Thousand'); end if;
    v := whole % 1000; if v > 0 then parts := parts || public.num_words(v::int); end if;
  end if;
  s := case when cardinality(parts) = 0 then 'Zero' else array_to_string(parts, ' ') end;
  s := s || ' ' || major;
  if frac > 0 then s := s || ' and ' || public.num_words(frac) || ' ' || minor; end if;
  s := s || ' Only';
  return regexp_replace(s, '(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (One|Two|Three|Four|Five|Six|Seven|Eight|Nine)', '\1-\2', 'g');
end $function$;
