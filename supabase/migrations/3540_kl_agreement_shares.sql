-- A second run stops here and changes nothing; 3540_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3540 and signature = '(done)') then raise exception '3540 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3540 · Kinetic agent agreement: every charge for import and export on its own, shared between us, the agent and the port (kagree a, D6)
--
-- What: * each charge says whether it is for our Exports or our Imports, has a rate per 20', per 40' or per BL, a currency, who collects it, and
--         three shares in percent (us, agent, port) that must add up to 100;
--       * the same charge can stand only once for a direction, so nothing is billed twice;
--       * the signed file is uploaded on the agreement (kept in the Admin-only SOA folder); an older file stays in the list when a newer one is added;
--       * an agreement ended early still counts up to its last day; two people cannot save over each other's draft;
--       * the port is matched without minding capitals and spaces (as before); changes are kept in the history.
-- Rights: as today, Admins of Kinetic only (kl_agency_admin). All these tables are empty on 25 Dec 2026.
-- Undo: 3540_undo.sql

alter table public.kl_agency_agreement_charges
  add column if not exists direction text not null default 'Import' check (direction in ('Export', 'Import')),
  add column if not exists rate_bl numeric check (rate_bl is null or rate_bl >= 0),
  add column if not exists agent_share_pct numeric not null default 0 check (agent_share_pct between 0 and 100),
  add column if not exists port_share_pct numeric not null default 0 check (port_share_pct between 0 and 100);
update public.kl_agency_agreement_charges set agent_share_pct = 100 - kinetic_share_pct where kinetic_share_pct + agent_share_pct + port_share_pct <> 100;
do $$ begin
  alter table public.kl_agency_agreement_charges add constraint kl_agr_charges_shares_100 check (kinetic_share_pct + agent_share_pct + port_share_pct = 100);
exception when duplicate_object then null; end $$;
create unique index if not exists kl_agr_charges_once on public.kl_agency_agreement_charges (agreement_id, direction, lower(trim(charge_name)));

-- newest last: [{path, name, at, by}]
alter table public.kl_agency_agreements add column if not exists signed_files jsonb not null default '[]'::jsonb;

create or replace function public.kl_agreement_save(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_status text; v_ref text; r jsonb; i int := 0;
        v_name text; v_dir text; v_us numeric; v_ag numeric; v_po numeric; v_seen timestamptz;
begin
  if not exists (select 1 from public.agents where id = nullif(p ->> 'agent_id', '')::uuid and tenant_id = v_ten) then
    raise exception 'Choose an agent of this company.';
  end if;
  if coalesce(trim(p ->> 'port'), '') = '' then raise exception 'Choose the port this agreement is for.'; end if;
  if nullif(p ->> 'valid_from', '') is null then raise exception 'The agreement needs a start date.'; end if;
  if nullif(p ->> 'valid_to', '')::date < (p ->> 'valid_from')::date then raise exception 'The end date is before the start date.'; end if;
  if nullif(p ->> 'commission_basis', '') is not null and nullif(p ->> 'commission_value', '') is null then raise exception 'Type the commission, or choose No commission.'; end if;
  if v_id is not null then
    select status, updated_at into v_status, v_seen from public.kl_agency_agreements where id = v_id and tenant_id = v_ten for update;
    if not found then raise exception 'Agreement not found.'; end if;
    if v_status <> 'draft' then raise exception 'Only a draft can be changed. Make a new version of an active agreement.'; end if;
    if p ? 'seen' and v_seen is distinct from nullif(p ->> 'seen', '')::timestamptz then raise exception 'Somebody else changed this draft while you had it open. Close it and open it again, so their changes are not lost.'; end if;
    update public.kl_agency_agreements set
      agent_id = (p ->> 'agent_id')::uuid, port = trim(p ->> 'port'),
      valid_from = (p ->> 'valid_from')::date, valid_to = nullif(p ->> 'valid_to', '')::date,
      currency = coalesce(nullif(upper(trim(p ->> 'currency')), ''), 'USD'),
      commission_basis = nullif(p ->> 'commission_basis', ''), commission_value = nullif(p ->> 'commission_value', '')::numeric,
      commission_scope = coalesce(nullif(p ->> 'commission_scope', ''), 'canvassed_only'),
      own_handling_per_box = nullif(p ->> 'own_handling_per_box', '')::numeric,
      dnd_kinetic_share_pct = nullif(p ->> 'dnd_kinetic_share_pct', '')::numeric,
      free_days_dry = nullif(p ->> 'free_days_dry', '')::int, free_days_special = nullif(p ->> 'free_days_special', '')::int,
      payment_terms_days = nullif(p ->> 'payment_terms_days', '')::int,
      note = nullif(trim(p ->> 'note'), ''), updated_at = now()
     where id = v_id;
  else
    perform pg_advisory_xact_lock(hashtext('kl_agency_ref:' || v_ten::text));
    select 'KL-AA-' || lpad((coalesce(max(nullif(regexp_replace(ref, '\D', '', 'g'), '')::int), 0) + 1)::text, 3, '0')
      into v_ref from public.kl_agency_agreements where tenant_id = v_ten;
    insert into public.kl_agency_agreements (tenant_id, ref, agent_id, port, valid_from, valid_to, currency, commission_basis, commission_value,
                                             commission_scope, own_handling_per_box, dnd_kinetic_share_pct, free_days_dry, free_days_special,
                                             payment_terms_days, note, replaces_id)
    values (v_ten, v_ref, (p ->> 'agent_id')::uuid, trim(p ->> 'port'), (p ->> 'valid_from')::date, nullif(p ->> 'valid_to', '')::date,
            coalesce(nullif(upper(trim(p ->> 'currency')), ''), 'USD'), nullif(p ->> 'commission_basis', ''), nullif(p ->> 'commission_value', '')::numeric,
            coalesce(nullif(p ->> 'commission_scope', ''), 'canvassed_only'), nullif(p ->> 'own_handling_per_box', '')::numeric,
            nullif(p ->> 'dnd_kinetic_share_pct', '')::numeric, nullif(p ->> 'free_days_dry', '')::int, nullif(p ->> 'free_days_special', '')::int,
            nullif(p ->> 'payment_terms_days', '')::int, nullif(trim(p ->> 'note'), ''),
            nullif(p ->> 'replaces_id', '')::uuid)
    returning id into v_id;
  end if;
  if p ? 'charges' then
    delete from public.kl_agency_agreement_charges where agreement_id = v_id;
    for r in select * from jsonb_array_elements(coalesce(p -> 'charges', '[]'::jsonb)) loop
      v_name := trim(coalesce(r ->> 'charge_name', ''));
      continue when v_name = '';
      i := i + 1;
      v_dir := coalesce(nullif(r ->> 'direction', ''), 'Import');
      v_us := coalesce(nullif(r ->> 'kinetic_share_pct', '')::numeric, 0);
      v_po := coalesce(nullif(r ->> 'port_share_pct', '')::numeric, 0);
      v_ag := coalesce(nullif(r ->> 'agent_share_pct', '')::numeric, 100 - v_us - v_po);
      if v_us + v_ag + v_po <> 100 then
        raise exception '% (%): the shares are us % + agent % + port % = %. They must add up to 100.', v_name, lower(v_dir), v_us, v_ag, v_po, v_us + v_ag + v_po;
      end if;
      if exists (select 1 from public.kl_agency_agreement_charges x where x.agreement_id = v_id and x.direction = v_dir and lower(trim(x.charge_name)) = lower(v_name)) then
        raise exception '% is typed twice for %.', v_name, lower(v_dir);
      end if;
      insert into public.kl_agency_agreement_charges (agreement_id, sort, direction, charge_name, rate_20, rate_40, rate_bl, rate_text, currency, collected_by, kinetic_share_pct, agent_share_pct, port_share_pct)
      values (v_id, i, v_dir, v_name, nullif(r ->> 'rate_20', '')::numeric, nullif(r ->> 'rate_40', '')::numeric, nullif(r ->> 'rate_bl', '')::numeric,
              nullif(trim(r ->> 'rate_text'), ''), coalesce(nullif(upper(trim(r ->> 'currency')), ''), 'USD'),
              coalesce(nullif(r ->> 'collected_by', ''), 'agent'), v_us, v_ag, v_po);
    end loop;
  end if;
  return v_id;
end $$;

create or replace function public.kl_agreement_new_version(p_id uuid, p_from date) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); p jsonb; v_start date;
begin
  if p_from is null then raise exception 'The new version needs a start date.'; end if;
  select a.valid_from, jsonb_build_object('agent_id', agent_id, 'port', port, 'valid_from', p_from, 'valid_to', case when valid_to >= p_from then valid_to end, 'currency', currency,
           'commission_basis', commission_basis, 'commission_value', commission_value, 'commission_scope', commission_scope,
           'own_handling_per_box', own_handling_per_box, 'dnd_kinetic_share_pct', dnd_kinetic_share_pct, 'free_days_dry', free_days_dry,
           'free_days_special', free_days_special, 'payment_terms_days', payment_terms_days, 'note', note, 'replaces_id', id,
           'charges', coalesce((select jsonb_agg(jsonb_build_object('direction', c.direction, 'charge_name', c.charge_name, 'rate_20', c.rate_20, 'rate_40', c.rate_40, 'rate_bl', c.rate_bl,
                      'rate_text', c.rate_text, 'currency', c.currency, 'collected_by', c.collected_by, 'kinetic_share_pct', c.kinetic_share_pct,
                      'agent_share_pct', c.agent_share_pct, 'port_share_pct', c.port_share_pct) order by c.sort)
                      from public.kl_agency_agreement_charges c where c.agreement_id = a.id), '[]'::jsonb))
    into v_start, p from public.kl_agency_agreements a where a.id = p_id and a.tenant_id = v_ten;
  if p is null then raise exception 'Agreement not found.'; end if;
  if p_from <= v_start then raise exception 'The new version has to start after the one it replaces (%).', to_char(v_start, 'DD/MM/YYYY'); end if;
  return public.kl_agreement_save(p);
end $$;

-- An agreement ended early still counts for the bookings up to its last day (it used to count for none of them, so an old month turned red)
create or replace function public.kl_agreement_on(p_agent uuid, p_port text, p_on date) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select a.id from public.kl_agency_agreements a
   where a.tenant_id = public.auth_tenant_id() and a.agent_id = p_agent and a.status in ('active', 'terminated')
     and lower(trim(a.port)) = lower(trim(coalesce(p_port, '')))
     and a.valid_from <= p_on and (a.valid_to is null or a.valid_to >= p_on)
   order by (a.status = 'active') desc, a.valid_from desc limit 1 $$;

-- The signed file. It can be added to an agreement in any state: it is often signed after it starts.
create or replace function public.kl_agreement_attach(p_id uuid, p_path text, p_name text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  if coalesce(p_path, '') not like v_ten::text || '/soa/agreements/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path) then
    raise exception 'The file did not arrive. Upload it again.';
  end if;
  update public.kl_agency_agreements set signed_copy_name = left(coalesce(nullif(trim(p_name), ''), 'Signed agreement'), 200), updated_at = now(),
         signed_files = signed_files || jsonb_build_array(jsonb_build_object('path', p_path, 'name', left(coalesce(nullif(trim(p_name), ''), 'Signed agreement'), 200), 'at', now(),
                                                                            'by', (select x.name from public.profiles x where x.id = auth.uid())))
   where id = p_id and tenant_id = v_ten;
  if not found then raise exception 'Agreement not found.'; end if;
end $$;
revoke all on function public.kl_agreement_attach(uuid, text, text) from public, anon;
grant execute on function public.kl_agreement_attach(uuid, text, text) to authenticated;

-- History, like every other record
drop trigger if exists kl_agency_agreements_audit on public.kl_agency_agreements;
create trigger kl_agency_agreements_audit after insert or update or delete on public.kl_agency_agreements for each row execute function public.audit_row_change();
drop trigger if exists kl_agency_agreement_charges_audit on public.kl_agency_agreement_charges;
create trigger kl_agency_agreement_charges_audit after insert or update or delete on public.kl_agency_agreement_charges for each row execute function public.audit_row_change();

insert into public._functions_before (migration, signature, body) values (3540, '(done)', 'select 1');
