-- 0530: "Add new" on the Customers page and the Agents page (RKS).
--  * An Admin's add is saved at once.
--  * A staff add needs the new tick (cust.add.use / agents.add.use). It is saved but marked pending: visible only to the person who added it
--    (and to approvers) until an Admin approves it in Approvals as a "New master entry" (the same master_addition machinery that booking
--    Add to master uses: 0289, 0292, 0303). Approve makes it a normal customer / agent; Reject removes it.
-- Agents get the same pending_by column and "hidden until approved" rule the parties already have (0303).
-- Nothing existing is changed: no column dropped, rks_master_add / decide_master_addition untouched. Kinetic and Fedrex are not affected
-- (the new function refuses any company that is not on the RKS rules; the two keys are catalogued for RKS only).
begin;

-- 1) the two new ticks (Staff: off until an Admin ticks them; Admin always may)
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('cust.add.use',   'rks', 'Customers / Parties', 'Add a new customer (staff need Admin approval): do', 'use', 'cust.list.view',   2079),
  ('agents.add.use', 'rks', 'Agents',              'Add a new agent (staff need Admin approval): do',    'use', 'agents.list.view', 2080)
on conflict (key) do nothing;

-- 2) agents can wait for approval, hidden from everyone but the adder (and approvers) until approved
alter table public.agents add column if not exists pending_by uuid;
drop policy if exists q7_pending_hidden on public.agents;
create policy q7_pending_hidden on public.agents as restrictive for select
  using ((pending_by is null) or (pending_by = (select auth.uid())) or (select public.appr_view('master_addition'::text, (public.auth_role() = 'admin'))));

-- 3) the add itself
create or replace function public.rks_add_customer_or_agent(p_kind text, p_values jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_row jsonb; v_id uuid := gen_random_uuid();
  v_tbl text; v_key text; v_name text; v_ctry text; v_ptype text; v_pending boolean; v_nice text;
  v text;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if p_kind = 'customer' then v_tbl := 'parties'; v_key := 'cust.add.use'; v_nice := 'customer';
  elsif p_kind = 'agent' then v_tbl := 'agents'; v_key := 'agents.add.use'; v_nice := 'agent';
  else raise exception 'That cannot be added from here.' using errcode = 'restrict_violation'; end if;
  if not public.acc_gate(v_key, v_role = 'admin') then raise exception 'You have not been given permission to add a new %.', v_nice using errcode = 'insufficient_privilege'; end if;
  v_pending := v_role <> 'admin';
  select name into v_me from public.profiles where id = auth.uid();
  p_values := coalesce(p_values, '{}'::jsonb);
  v_name := nullif(trim(coalesce(p_values ->> case when p_kind = 'customer' then 'legal_name' else 'name' end, '')), '');
  if v_name is null then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
  v_ctry := nullif(trim(coalesce(p_values ->> 'country', '')), '');

  perform set_config('app.master_change_apply', '1', true);
  if p_kind = 'customer' then
    v_ptype := case when p_values ->> 'party_type' in ('Local', 'Overseas') then p_values ->> 'party_type'
                    when v_ctry is null or v_ctry ~* '^(india|in|ind|bharat)$' then 'Local' else 'Overseas' end;
    insert into public.parties (id, tenant_id, legal_name, display_name, party_type, roles, city, country, pan, gstin, iec, email, phone, remarks, pending_by)
    values (v_id, v_ten, v_name, v_name, v_ptype, array['Customer'], nullif(trim(coalesce(p_values ->> 'city', '')), ''), v_ctry,
            nullif(upper(trim(coalesce(p_values ->> 'pan', ''))), ''), nullif(upper(trim(coalesce(p_values ->> 'gstin', ''))), ''), nullif(upper(trim(coalesce(p_values ->> 'iec', ''))), ''),
            nullif(trim(coalesce(p_values ->> 'email', '')), ''), nullif(trim(coalesce(p_values ->> 'phone', '')), ''),
            'Added from the Customers page on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY') || ' by ' || coalesce(v_me, 'staff') || '.',
            case when v_pending then auth.uid() end);
    select to_jsonb(p.*) into v_row from public.parties p where p.id = v_id;
  else
    if exists (select 1 from public.agents a where a.tenant_id = v_ten and lower(trim(a.name)) = lower(v_name)) then
      perform set_config('app.master_change_apply', '', true);
      raise exception 'That agent is already in the master.' using errcode = 'unique_violation';
    end if;
    insert into public.agents (id, tenant_id, name, code, country, city, status, review_status, pending_by)
    values (v_id, v_ten, v_name, nullif(trim(coalesce(p_values ->> 'code', '')), ''), v_ctry, nullif(trim(coalesce(p_values ->> 'city', '')), ''),
            'Active', 'Needs review', case when v_pending then auth.uid() end);
    select to_jsonb(a.*) into v_row from public.agents a where a.id = v_id;
  end if;
  perform set_config('app.master_change_apply', '', true);

  if v_pending then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (v_ten, 'master_addition', v_id::text, v_name,
            'New ' || v_nice || ': ' || v_name || ' (waiting for approval; only the person who added it can see it)',
            coalesce(v_me, 'Staff'), auth.uid(), 'Pending',
            jsonb_build_object('table', v_tbl, 'id', v_id::text, 'name', v_name, 'row', v_row));
  end if;
  return v_row || jsonb_build_object('pending', v_pending);
end $function$;

revoke all on function public.rks_add_customer_or_agent(text, jsonb) from public, anon;
grant execute on function public.rks_add_customer_or_agent(text, jsonb) to authenticated;

commit;
