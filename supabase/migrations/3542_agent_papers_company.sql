-- A second run stops here and changes nothing; 3542_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3542 and signature = '(done)') then raise exception '3542 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3542 · Agent papers in the name of our Dubai company, for RKS and Kinetic (kagree c; D7)
--
-- What: * one place for the company that stands on the papers to agents (name, address, tax number, bank, logo). One record for RKS and Kinetic: typed once;
--       * it is used only when name, address, tax number, bank, account (or IBAN) and SWIFT are all filled. Until then the RKS debit note keeps RKS's name
--         and nothing changes: same numbers, same checks (LUT, country, dollar rate);
--       * a note keeps the issuer it was raised with, so a note raised in RKS's name never changes its name later;
--       * a note issued by the Dubai company needs no Indian LUT, so that check falls away then, and only then;
--       * Kinetic gets the debit note for what the agent owes for a month (his collections that are ours). It can be raised only once the details are in.
-- Rights: Admins of RKS or Kinetic. An agent signed in to the Kinetic portal gets the printed details only (his statement prints them). Staff: refused.
-- Money: a note changes no balance. The SOA is the only figure for what an agent owes.
-- Undo: 3542_undo.sql

create table if not exists public.agent_papers_company (
  id          uuid primary key default '00000000-0000-4000-8000-00000000a610' check (id = '00000000-0000-4000-8000-00000000a610'),  -- one row only
  legal_name  text, address text, country text, tax_no text, phone text, email text, website text,
  bank_name   text, bank_address text, account_name text, account_no text, iban text, swift text,
  logo        text check (logo is null or (logo ~ '^data:image/(png|jpeg);base64,' and length(logo) <= 300000)),
  updated_by_name text, updated_at timestamptz not null default now()
);
alter table public.agent_papers_company enable row level security;
revoke all on public.agent_papers_company from public, anon, authenticated;
drop trigger if exists agent_papers_company_audit on public.agent_papers_company;
create trigger agent_papers_company_audit after insert or update or delete on public.agent_papers_company for each row execute function public.audit_row_change();

create or replace function public._agent_papers_missing(c public.agent_papers_company) returns text[]
language sql immutable set search_path to 'public' as $$
  select array_remove(array[
    case when nullif(trim(c.legal_name), '') is null then 'name' end, case when nullif(trim(c.address), '') is null then 'address' end,
    case when nullif(trim(c.tax_no), '') is null then 'tax number' end, case when nullif(trim(c.bank_name), '') is null then 'bank' end,
    case when coalesce(nullif(trim(c.account_no), ''), nullif(trim(c.iban), '')) is null then 'account number or IBAN' end,
    case when nullif(trim(c.swift), '') is null then 'SWIFT' end], null) $$;
revoke all on function public._agent_papers_missing(public.agent_papers_company) from public, anon, authenticated;

-- what is printed, or null while something is missing
create or replace function public._agent_papers_issuer() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select to_jsonb(c) - 'id' - 'updated_by_name' - 'updated_at' from public.agent_papers_company c where cardinality(public._agent_papers_missing(c)) = 0 $$;
revoke all on function public._agent_papers_issuer() from public, anon, authenticated;

create or replace function public._agent_papers_may() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and public.is_admin() and (public.is_rks_tenant(public.auth_tenant_id()) or public.kl_tenant(public.auth_tenant_id())) $$;
revoke all on function public._agent_papers_may() from public, anon, authenticated;

create or replace function public.agent_papers_company() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare c public.agent_papers_company%rowtype;
begin
  if not public._agent_papers_may() then
    if public.kl_on() and public.portal_kind() = 'agent' then return jsonb_build_object('ready', public._agent_papers_issuer() is not null, 'company', public._agent_papers_issuer()); end if;
    raise exception 'The company on agent papers is for Admins only.' using errcode = '42501';
  end if;
  select * into c from public.agent_papers_company;
  return jsonb_build_object('ready', c.id is not null and cardinality(public._agent_papers_missing(c)) = 0, 'missing', to_jsonb(public._agent_papers_missing(c)),
    'company', case when c.id is not null then to_jsonb(c) - 'id' end);
end $$;

create or replace function public.agent_papers_company_set(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; t text;
begin
  if not public._agent_papers_may() then raise exception 'Only an Admin of RKS or Kinetic can change the company on agent papers.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('agent_papers_company'));
  if p ? 'seen' and (select c.updated_at from public.agent_papers_company c) is distinct from nullif(p ->> 'seen', '')::timestamptz then
    raise exception 'Somebody else changed these details while you had it open. Load the page again and check them, the bank details above all.'; end if;
  foreach t in array array['legal_name', 'address', 'country', 'tax_no', 'phone', 'email', 'website', 'bank_name', 'bank_address', 'account_name', 'account_no', 'iban', 'swift'] loop
    if length(coalesce(p ->> t, '')) > 400 then raise exception 'One of the details is too long.'; end if;
  end loop;
  if nullif(p ->> 'swift', '') is not null and upper(regexp_replace(p ->> 'swift', '\s', '', 'g')) !~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$' then raise exception 'The SWIFT code has 8 or 11 letters and numbers, for example ABCDAEAD.'; end if;
  if nullif(p ->> 'iban', '') is not null and upper(regexp_replace(p ->> 'iban', '\s', '', 'g')) !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$' then raise exception 'The IBAN does not look right. It starts with two letters and two numbers, for example AE07...'; end if;
  if nullif(p ->> 'logo', '') is not null and (p ->> 'logo' !~ '^data:image/(png|jpeg);base64,' or length(p ->> 'logo') > 300000) then raise exception 'The logo has to be a PNG or JPG under 200 KB.'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.agent_papers_company (legal_name, address, country, tax_no, phone, email, website, bank_name, bank_address, account_name, account_no, iban, swift, logo, updated_by_name)
  values (nullif(trim(p ->> 'legal_name'), ''), nullif(trim(p ->> 'address'), ''), nullif(trim(p ->> 'country'), ''), nullif(trim(p ->> 'tax_no'), ''), nullif(trim(p ->> 'phone'), ''), nullif(trim(p ->> 'email'), ''), nullif(trim(p ->> 'website'), ''),
          nullif(trim(p ->> 'bank_name'), ''), nullif(trim(p ->> 'bank_address'), ''), nullif(trim(p ->> 'account_name'), ''), nullif(trim(p ->> 'account_no'), ''), upper(nullif(regexp_replace(p ->> 'iban', '\s', '', 'g'), '')), upper(nullif(regexp_replace(p ->> 'swift', '\s', '', 'g'), '')), nullif(p ->> 'logo', ''), v_me)
  on conflict (id) do update set legal_name = excluded.legal_name, address = excluded.address, country = excluded.country, tax_no = excluded.tax_no, phone = excluded.phone, email = excluded.email, website = excluded.website,
    bank_name = excluded.bank_name, bank_address = excluded.bank_address, account_name = excluded.account_name, account_no = excluded.account_no, iban = excluded.iban, swift = excluded.swift, logo = excluded.logo,
    updated_by_name = excluded.updated_by_name, updated_at = clock_timestamp();
  return public.agent_papers_company();
end $$;

-- ── RKS: the debit note keeps the issuer it was raised with ────────────────────────────────────────────────────────────────
alter table public.soa_rebate_invoices add column if not exists issuer jsonb;
do $$ declare d text; a text; b text; begin
  select pg_get_functiondef('public.rks_soa_raise_rebate_invoice(uuid)'::regprocedure) into d;
  a := 'amount_in_words, lines, created_by_name)'; b := 'amount_in_words, lines, created_by_name, issuer)';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'rks_soa_raise_rebate_invoice has changed (1)'; end if; d := replace(d, a, b);
  a := '(select p.name from public.profiles p where p.id = auth.uid())) returning id'; b := '(select p.name from public.profiles p where p.id = auth.uid()), public._agent_papers_issuer()) returning id';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'rks_soa_raise_rebate_invoice has changed (2)'; end if; d := replace(d, a, b);
  a := '(select trim(c.lut_number) from public.company_settings c where c.tenant_id = v_t)'; b := 'case when public._agent_papers_issuer() is null then ' || a || ' else '''' end';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'rks_soa_raise_rebate_invoice has changed (3)'; end if; d := replace(d, a, b);
  execute d;
  select pg_get_functiondef('public._rks_soa_missing(uuid, uuid, date)'::regprocedure) into d;
  a := 'if not exists (select 1 from public.company_settings c where c.tenant_id = p_tenant'; b := 'if public._agent_papers_issuer() is null and not exists (select 1 from public.company_settings c where c.tenant_id = p_tenant';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '_rks_soa_missing has changed'; end if;
  execute replace(d, a, b);
end $$;

-- ── Kinetic: the debit note for a month ────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.kl_agent_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  agent_id uuid not null references public.agents(id) on delete restrict,
  settlement_id uuid not null references public.kl_settlements(id) on delete restrict,
  invoice_no text not null, invoice_date date not null,
  bill_to_name text not null, bill_to_address text, bill_to_country text not null,
  currency text not null, amount numeric not null check (amount > 0), amount_in_words text,
  lines jsonb not null, issuer jsonb not null,
  status text not null default 'Raised' check (status in ('Raised', 'Cancelled')),
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  cancelled_by_name text, cancelled_at timestamptz, cancel_reason text,
  unique (tenant_id, invoice_no)
);
create unique index if not exists kl_agent_notes_one_live on public.kl_agent_notes (settlement_id) where status = 'Raised';
alter table public.kl_agent_notes enable row level security;
revoke all on public.kl_agent_notes from public, anon, authenticated;
grant select on public.kl_agent_notes to authenticated;
drop policy if exists "kl agent notes admin read" on public.kl_agent_notes;
create policy "kl agent notes admin read" on public.kl_agent_notes for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));
drop trigger if exists kl_agent_notes_audit on public.kl_agent_notes;
create trigger kl_agent_notes_audit after insert or update or delete on public.kl_agent_notes for each row execute function public.audit_row_change();

create or replace function public._kl_note_missing(p_agent uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare m text[] := '{}'; v_n text; v_c text; c public.agent_papers_company%rowtype;
begin
  select a.name, nullif(trim(a.country), '') into v_n, v_c from public.agents a where a.id = p_agent;
  if v_c is null then m := m || ('The country of ' || coalesce(v_n, 'the agent') || ' is blank. Fill it on the agent''s page.');
  elsif v_c ~* '^(india|in|ind)$' then m := m || (v_n || ' is in India. A note inside India needs GST: make it from Invoicing after asking your CA.'); end if;
  select * into c from public.agent_papers_company;
  if public._agent_papers_issuer() is null then m := m || ('The details of our company for agent papers are not complete (' || array_to_string(public._agent_papers_missing(c), ', ') || '). Fill them in Settings, Company.'); end if;
  return m;
end $$;
revoke all on function public._kl_note_missing(uuid) from public, anon, authenticated;

create or replace function public.kl_agent_note_state(p_settlement uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record;
begin
  select id, agent_id, status into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten;
  if not found then raise exception 'Statement not found.'; end if;
  return jsonb_build_object(
    'to_invoice', (select coalesce(sum(l.kinetic_due), 0) from public.kl_settlement_lines l where l.settlement_id = s.id and not l.removed),
    'missing', to_jsonb(public._kl_note_missing(s.agent_id)),
    'note', (select to_jsonb(n) - 'tenant_id' - 'created_by' from public.kl_agent_notes n where n.settlement_id = s.id and n.status = 'Raised'),
    'cancelled', coalesce((select jsonb_agg(jsonb_build_object('no', n.invoice_no, 'amount', n.amount, 'by', n.cancelled_by_name, 'reason', n.cancel_reason) order by n.created_at) from public.kl_agent_notes n where n.settlement_id = s.id and n.status = 'Cancelled'), '[]'::jsonb));
end $$;

create or replace function public.kl_agent_note_raise(p_settlement uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; a record; v_miss text[]; v_amt numeric; v_lines jsonb; v_no text; v_id uuid;
begin
  select * into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status not in ('finalised', 'settled') then raise exception 'Finalise the statement first. The debit note is made from the final figures.'; end if;
  if exists (select 1 from public.kl_agent_notes n where n.settlement_id = s.id and n.status = 'Raised') then raise exception 'The debit note for this month is already raised.'; end if;
  v_miss := public._kl_note_missing(s.agent_id);
  if cardinality(v_miss) > 0 then raise exception 'The debit note cannot be made yet. %', array_to_string(v_miss, ' '); end if;
  select coalesce(sum(l.kinetic_due), 0), jsonb_agg(jsonb_build_object('what', coalesce(l.charge, l.what), 'ref', b.booking_ref, 'amount', l.kinetic_due, 'bl', (select string_agg(nullif(trim(x.bl_number), ''), ', ' order by x.bl_number) from public.bls x where x.booking_id = b.id and lower(x.role) = 'house' and x.cancelled_at is null),
           'mix', nullif(concat_ws(' + ', case when n.n20 > 0 then n.n20 || 'X20' end, case when n.n40 > 0 then n.n40 || 'X40' end), '')) order by b.booking_ref nulls last, case l.kind when 'freight_collect' then 1 when 'local_charge' then 2 else 3 end, l.charge)
    into v_amt, v_lines from public.kl_settlement_lines l left join public.bookings b on b.id = l.booking_id left join lateral public._kl_soa_boxes(b.id) n on true
   where l.settlement_id = s.id and not l.removed and l.kinetic_due > 0;
  if coalesce(v_amt, 0) <= 0 then raise exception 'The agent owes us nothing for this month, so there is nothing to put on a debit note.'; end if;
  select coalesce(nullif(trim(x.legal_name), ''), x.name) as name, trim(x.country) as country, nullif(trim(concat_ws(', ', nullif(trim(x.address), ''), nullif(trim(x.city), ''))), '') as address into a from public.agents x where x.id = s.agent_id;
  v_no := 'KD' || public.fy_code() || '-' || lpad(public.next_document_number('kl_agent_note', public.fy_code())::text, 4, '0');
  insert into public.kl_agent_notes (tenant_id, agent_id, settlement_id, invoice_no, invoice_date, bill_to_name, bill_to_address, bill_to_country, currency, amount, amount_in_words, lines, issuer, created_by_name)
  values (v_ten, s.agent_id, s.id, v_no, (now() at time zone 'Asia/Kolkata')::date, a.name, a.address, a.country, s.currency, v_amt, public.amount_in_words(v_amt, s.currency), v_lines, public._agent_papers_issuer(),
          (select p.name from public.profiles p where p.id = auth.uid())) returning id into v_id;
  return jsonb_build_object('id', v_id, 'invoice_no', v_no, 'amount', v_amt);
end $$;

create or replace function public.kl_agent_note_cancel(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for cancelling this debit note.'; end if;
  update public.kl_agent_notes set status = 'Cancelled', cancel_reason = trim(p_reason), cancelled_at = now(), cancelled_by_name = (select p.name from public.profiles p where p.id = auth.uid())
   where id = p_id and tenant_id = v_ten and status = 'Raised';
  if not found then raise exception 'That debit note was not found, or it is cancelled already.'; end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['agent_papers_company()', 'agent_papers_company_set(jsonb)', 'kl_agent_note_state(uuid)', 'kl_agent_note_raise(uuid)', 'kl_agent_note_cancel(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3542, '(done)', 'select 1');
