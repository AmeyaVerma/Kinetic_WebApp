-- undo 3540: the earlier save and new-version functions; the added columns stay (old values kept)
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists kl_agency_agreements_audit on public.kl_agency_agreements;
drop trigger if exists kl_agency_agreement_charges_audit on public.kl_agency_agreement_charges;
drop function if exists public.kl_agreement_attach(uuid, text, text);
CREATE OR REPLACE FUNCTION public.kl_agreement_on(p_agent uuid, p_port text, p_on date)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select a.id from public.kl_agency_agreements a
   where a.tenant_id = public.auth_tenant_id() and a.agent_id = p_agent and a.status = 'active'
     and lower(trim(a.port)) = lower(trim(coalesce(p_port, '')))
     and a.valid_from <= p_on and (a.valid_to is null or a.valid_to >= p_on)
   order by a.valid_from desc limit 1 $function$
;
drop index if exists public.kl_agr_charges_once;
alter table public.kl_agency_agreement_charges drop constraint if exists kl_agr_charges_shares_100;
CREATE OR REPLACE FUNCTION public.kl_agreement_save(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_status text; v_ref text; r jsonb; i int := 0;
begin
  if not exists (select 1 from public.agents where id = (p ->> 'agent_id')::uuid and tenant_id = v_ten) then
    raise exception 'Choose an agent of this company.';
  end if;
  if coalesce(trim(p ->> 'port'), '') = '' then raise exception 'Choose the port this agreement is for.'; end if;
  if nullif(p ->> 'valid_from', '') is null then raise exception 'The agreement needs a start date.'; end if;
  if v_id is not null then
    select status into v_status from public.kl_agency_agreements where id = v_id and tenant_id = v_ten for update;
    if not found then raise exception 'Agreement not found.'; end if;
    if v_status <> 'draft' then raise exception 'Only a draft can be changed. Make a new version of an active agreement.'; end if;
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
      signed_copy_name = nullif(trim(p ->> 'signed_copy_name'), ''), note = nullif(trim(p ->> 'note'), ''),
      updated_at = now()
     where id = v_id;
  else
    perform pg_advisory_xact_lock(hashtext('kl_agency_ref:' || v_ten::text));
    select 'KL-AA-' || lpad((coalesce(max(nullif(regexp_replace(ref, '\D', '', 'g'), '')::int), 0) + 1)::text, 3, '0')
      into v_ref from public.kl_agency_agreements where tenant_id = v_ten;
    insert into public.kl_agency_agreements (tenant_id, ref, agent_id, port, valid_from, valid_to, currency, commission_basis, commission_value,
                                             commission_scope, own_handling_per_box, dnd_kinetic_share_pct, free_days_dry, free_days_special,
                                             payment_terms_days, signed_copy_name, note, replaces_id)
    values (v_ten, v_ref, (p ->> 'agent_id')::uuid, trim(p ->> 'port'), (p ->> 'valid_from')::date, nullif(p ->> 'valid_to', '')::date,
            coalesce(nullif(upper(trim(p ->> 'currency')), ''), 'USD'), nullif(p ->> 'commission_basis', ''), nullif(p ->> 'commission_value', '')::numeric,
            coalesce(nullif(p ->> 'commission_scope', ''), 'canvassed_only'), nullif(p ->> 'own_handling_per_box', '')::numeric,
            nullif(p ->> 'dnd_kinetic_share_pct', '')::numeric, nullif(p ->> 'free_days_dry', '')::int, nullif(p ->> 'free_days_special', '')::int,
            nullif(p ->> 'payment_terms_days', '')::int, nullif(trim(p ->> 'signed_copy_name'), ''), nullif(trim(p ->> 'note'), ''),
            nullif(p ->> 'replaces_id', '')::uuid)
    returning id into v_id;
  end if;
  if p ? 'charges' then
    delete from public.kl_agency_agreement_charges where agreement_id = v_id;
    for r in select * from jsonb_array_elements(coalesce(p -> 'charges', '[]'::jsonb)) loop
      continue when coalesce(trim(r ->> 'charge_name'), '') = '';
      i := i + 1;
      insert into public.kl_agency_agreement_charges (agreement_id, sort, charge_name, rate_20, rate_40, rate_text, currency, collected_by, kinetic_share_pct)
      values (v_id, i, trim(r ->> 'charge_name'), nullif(r ->> 'rate_20', '')::numeric, nullif(r ->> 'rate_40', '')::numeric,
              nullif(trim(r ->> 'rate_text'), ''), coalesce(nullif(upper(trim(r ->> 'currency')), ''), 'USD'),
              coalesce(nullif(r ->> 'collected_by', ''), 'agent'), coalesce(nullif(r ->> 'kinetic_share_pct', '')::numeric, 0));
    end loop;
  end if;
  return v_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_agreement_new_version(p_id uuid, p_from date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); v_new uuid; p jsonb;
begin
  select jsonb_build_object('agent_id', agent_id, 'port', port, 'valid_from', p_from, 'valid_to', valid_to, 'currency', currency,
           'commission_basis', commission_basis, 'commission_value', commission_value, 'commission_scope', commission_scope,
           'own_handling_per_box', own_handling_per_box, 'dnd_kinetic_share_pct', dnd_kinetic_share_pct, 'free_days_dry', free_days_dry,
           'free_days_special', free_days_special, 'payment_terms_days', payment_terms_days, 'note', note, 'replaces_id', id,
           'charges', coalesce((select jsonb_agg(jsonb_build_object('charge_name', c.charge_name, 'rate_20', c.rate_20, 'rate_40', c.rate_40,
                      'rate_text', c.rate_text, 'currency', c.currency, 'collected_by', c.collected_by, 'kinetic_share_pct', c.kinetic_share_pct) order by c.sort)
                      from public.kl_agency_agreement_charges c where c.agreement_id = a.id), '[]'::jsonb))
    into p from public.kl_agency_agreements a where a.id = p_id and a.tenant_id = v_ten;
  if p is null then raise exception 'Agreement not found.'; end if;
  if p_from is null then raise exception 'The new version needs a start date.'; end if;
  v_new := public.kl_agreement_save(p);
  return v_new;
end $function$
;
delete from public._functions_before where migration = 3540 and signature = '(done)';
