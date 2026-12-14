-- 1181 RKS final build, Part E: Parties master.
-- Written only. NOT APPLIED. Apply after 1180.
--   1. DATA CHANGE: the Agent role tag comes off parties (his decision: "Remove the Agent role tag from Parties. Agents live only in
--      the Agents master"). About 12 RKS parties carry it today (e.g. 7 WORLD STONA, AARK GLOBALEX). The party rows stay; only the
--      'Agent' entry in parties.roles goes. Agents themselves live in public.agents and are not touched. Count before applying:
--        select count(*) from parties p where public.is_rks_tenant(p.tenant_id) and 'Agent' = any (p.roles);
--      List before applying (keep the output, it is the only undo):
--        select id, code, coalesce(legal_name, display_name), roles from parties p where public.is_rks_tenant(p.tenant_id) and 'Agent' = any (p.roles);
--   2. rks_party_id_clash(): "warn when the same GSTIN or IEC already belongs to another party". Used by the Add customer form and
--      the party Details tab. Warns only; nothing is refused.
--   3. rks_party_fill_from_gstin(): fills the state, address, city and PIN a GSTIN gave on a new party (empty columns only).
-- Rollback: put the roles back from the list above; drop function public.rks_party_id_clash(text, text, uuid);
--   drop function public.rks_party_fill_from_gstin(uuid, text, text, text, text).

-- 1. Agent tag off parties (RKS only)
update public.parties p set roles = array_remove(p.roles, 'Agent')
 where public.is_rks_tenant(p.tenant_id) and 'Agent' = any (p.roles);

-- 2. Same GSTIN or IEC on another party
create or replace function public.rks_party_id_clash(p_gstin text, p_iec text, p_exclude uuid default null)
returns table (id uuid, name text, code text, gstin text, iec text, reason text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_g text := upper(regexp_replace(coalesce(p_gstin, ''), '\s', '', 'g')); v_i text := upper(regexp_replace(coalesce(p_iec, ''), '\s', '', 'g'));
begin
  if auth.uid() is null or public.auth_tenant_id() is null or public.auth_role() in ('customer', 'agent') then return; end if;
  if length(v_g) < 10 then v_g := ''; end if;
  if length(v_i) < 10 then v_i := ''; end if;
  if v_g = '' and v_i = '' then return; end if;
  return query
    select p.id, coalesce(p.legal_name, p.display_name), p.code, p.gstin, p.iec,
           case when v_g <> '' and upper(regexp_replace(coalesce(p.gstin, ''), '\s', '', 'g')) = v_g then 'Same GSTIN' else 'Same IEC' end
      from public.parties p
     where p.tenant_id = public.auth_tenant_id() and p.merged_into is null and (p_exclude is null or p.id <> p_exclude)
       and ((v_g <> '' and upper(regexp_replace(coalesce(p.gstin, ''), '\s', '', 'g')) = v_g)
         or (v_i <> '' and upper(regexp_replace(coalesce(p.iec, ''), '\s', '', 'g')) = v_i))
     order by 6, 2 limit 5;
end $$;
revoke all on function public.rks_party_id_clash(text, text, uuid) from public, anon;
grant execute on function public.rks_party_id_clash(text, text, uuid) to authenticated;

-- 3. GSTIN autofill, second half: after the Add customer form made the party (rks_add_customer_or_agent, which takes no state or
--    address), this fills the state, address, city and PIN that the GSTIN gave. Only EMPTY columns are filled; nothing typed is replaced.
--    Same gate as adding a customer (cust.add.use, Admin always).
create or replace function public.rks_party_fill_from_gstin(p_party uuid, p_state text, p_address text, p_city text, p_postal text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role();
begin
  if auth.uid() is null or v_ten is null or v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate('cust.add.use', v_role = 'admin') then raise exception 'You have not been given permission to add a new customer.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.master_change_apply', '1', true);
  update public.parties p set
         state = coalesce(nullif(btrim(p.state), ''), nullif(btrim(coalesce(p_state, '')), '')),
         address_line = coalesce(nullif(btrim(p.address_line), ''), nullif(btrim(coalesce(p_address, '')), '')),
         city = coalesce(nullif(btrim(p.city), ''), nullif(btrim(coalesce(p_city, '')), '')),
         postal_code = coalesce(nullif(btrim(p.postal_code), ''), nullif(btrim(coalesce(p_postal, '')), ''))
   where p.id = p_party and p.tenant_id = v_ten;
  perform set_config('app.master_change_apply', '', true);
end $$;
revoke all on function public.rks_party_fill_from_gstin(uuid, text, text, text, text) from public, anon;
grant execute on function public.rks_party_fill_from_gstin(uuid, text, text, text, text) to authenticated;
