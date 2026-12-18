-- 1267 (Ameya, 17 Dec): the invoice editor's "Bill to (Parties master)" box.
--   1. invoice_party_add: "Add to Master" for a bill-to that is not in the master. A GSTIN is required; the state, PAN and
--      country (India) are taken from it, so the new party is ready to invoice at once. Same people who may already add a party
--      anywhere (customer add, booking add-to-master, parties master ticks, or Admin). RKS and Kinetic only (ff_rules_tenant), as
--      rks_master_add. Never pending: RKS-rules companies add directly (0837).
--   2. invoice_party_fill_tax: a bill-to with no GSTIN and/or no state. Whoever may make or edit an invoice (or edit the parties
--      master) fills them in from the invoice, and they are saved on the party in the master. It only FILLS what is blank: a GSTIN
--      or state already on the party is never changed here (that stays with "Request a change" / the master), and a GSTIN whose
--      state differs from the party's saved state is refused rather than left out of step.
-- Nothing else changes. The usual party triggers still run (GSTIN format and PAN match, duplicate GSTIN, identity guard, audit).
-- save_invoice already reads the party's GSTIN and state when the invoice is saved, so the invoice follows the master.

create or replace function public.invoice_party_add(p_name text, p_gstin text, p_state text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_id uuid := gen_random_uuid();
  v_name text := nullif(btrim(coalesce(p_name, '')), ''); v_g text := nullif(upper(btrim(coalesce(p_gstin, ''))), '');
  v_code text; v_sname text; v_problem text; v_other text; v_row public.parties;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate_any(array['cust.add.use', 'rb.shipment.add_master.use'] || public.master_keys('parties'), v_role = 'admin') then
    raise exception 'You have not been given permission to add a new party to the master.' using errcode = 'insufficient_privilege';
  end if;
  if v_name is null then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
  if v_g is null then raise exception 'A GSTIN is needed before the party can be added.' using errcode = 'check_violation'; end if;
  v_problem := public.gstin_problem(v_g, null);
  if v_problem is not null then raise exception '%', v_problem using errcode = 'check_violation'; end if;
  v_code := left(v_g, 2);
  v_sname := public.gst_state_name(v_code);
  if nullif(btrim(coalesce(p_state, '')), '') is not null and public.gst_state_code_from_name(p_state) is distinct from v_code then
    raise exception 'This GSTIN is registered in %, but the state picked is %. Check the GSTIN or the state.', coalesce(v_sname, 'state ' || v_code), btrim(p_state) using errcode = 'check_violation';
  end if;
  select coalesce(p.display_name, p.legal_name) into v_other from public.parties p
   where p.tenant_id = v_ten and p.merged_into is null
     and (lower(btrim(p.legal_name)) = lower(v_name) or lower(btrim(p.display_name)) = lower(v_name)) limit 1;
  if v_other is not null then
    raise exception '% is already in the master. Pick it from the list.', v_other using errcode = 'unique_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.master_change_apply', '1', true);
  insert into public.parties (id, tenant_id, legal_name, display_name, party_type, roles, gstin, pan, state, country, remarks)
  values (v_id, v_ten, v_name, v_name, 'Local', array['Customer'], v_g, substr(v_g, 3, 10), v_sname, 'India',
          'Added from an invoice (Bill to) on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY') || ' by ' || coalesce(v_me, 'staff') || '. Address still to be completed.')
  returning * into v_row;
  perform set_config('app.master_change_apply', '', true);
  return jsonb_build_object('id', v_row.id, 'name', coalesce(v_row.display_name, v_row.legal_name), 'code', v_row.code,
                            'gstin', v_row.gstin, 'state', v_row.state, 'country', v_row.country);
end $function$;

create or replace function public.invoice_party_fill_tax(p_party uuid, p_gstin text, p_state text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); p public.parties;
  v_g text := nullif(upper(btrim(coalesce(p_gstin, ''))), ''); v_s text := nullif(btrim(coalesce(p_state, '')), '');
  v_code text; v_sname text; v_old_code text; v_problem text; v_row public.parties;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'rb.invoicing.use', 'kb.invoicing.use'] || public.master_keys('parties'), v_role = 'admin') then
    raise exception 'You have not been given permission to change this party.' using errcode = 'insufficient_privilege';
  end if;
  select * into p from public.parties where id = p_party and tenant_id = v_ten and merged_into is null for update;
  if not found then raise exception 'That party is not in this company''s master.' using errcode = 'no_data_found'; end if;
  if v_g is null and v_s is null then raise exception 'Enter the GSTIN or pick the state.' using errcode = 'check_violation'; end if;

  if v_g is not null then
    if nullif(btrim(coalesce(p.gstin, '')), '') is not null and upper(btrim(p.gstin)) <> v_g then
      raise exception 'This party already has GSTIN %. A filled GSTIN changes only through "Request a change" on the party.', upper(btrim(p.gstin)) using errcode = 'restrict_violation';
    end if;
    v_problem := public.gstin_problem(v_g, nullif(btrim(coalesce(p.pan, '')), ''));
    if v_problem is not null then raise exception '%', v_problem using errcode = 'check_violation'; end if;
    v_code := left(v_g, 2);
    if v_s is not null and public.gst_state_code_from_name(v_s) is distinct from v_code then
      raise exception 'This GSTIN is registered in %, but the state picked is %. Check the GSTIN or the state.', coalesce(public.gst_state_name(v_code), 'state ' || v_code), v_s using errcode = 'check_violation';
    end if;
  else
    v_code := public.gst_state_code_from_name(v_s);
    if v_code is null then raise exception 'Pick the state from the list.' using errcode = 'check_violation'; end if;
  end if;
  v_sname := public.gst_state_name(v_code);

  v_old_code := public.gst_state_code_from_name(nullif(btrim(coalesce(p.state, '')), ''));
  if nullif(btrim(coalesce(p.state, '')), '') is not null and v_old_code is distinct from v_code then
    raise exception 'The party''s saved state is %, but this is %. Fix the state on the party in the master first.', btrim(p.state), coalesce(v_sname, 'state ' || v_code) using errcode = 'restrict_violation';
  end if;

  perform set_config('app.master_change_apply', '1', true);
  update public.parties x set
         gstin = coalesce(nullif(btrim(x.gstin), ''), v_g),
         pan = case when nullif(btrim(coalesce(x.pan, '')), '') is null and v_g is not null then substr(v_g, 3, 10) else x.pan end,
         state = coalesce(nullif(btrim(x.state), ''), v_sname),
         country = coalesce(nullif(btrim(x.country), ''), 'India')
   where x.id = p.id
  returning * into v_row;
  perform set_config('app.master_change_apply', '', true);
  return jsonb_build_object('id', v_row.id, 'gstin', v_row.gstin, 'state', v_row.state, 'country', v_row.country);
end $function$;

revoke all on function public.invoice_party_add(text, text, text) from public, anon;
revoke all on function public.invoice_party_fill_tax(uuid, text, text) from public, anon;
grant execute on function public.invoice_party_add(text, text, text) to authenticated, service_role;
grant execute on function public.invoice_party_fill_tax(uuid, text, text) to authenticated, service_role;
