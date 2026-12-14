-- 1180 RKS final build, Part E (Siddharth's final walkthrough, 14-15 Dec 2026): Agents master and Agent page.
-- Written only. NOT APPLIED. Apply after everything up to 1019 is in.
--   1. agents.default_currency (USD unless set). Agent page "Default currency"; the Add agent form makes it required.
--   2. rks_agent_add_extras(): what the Add agent form saves after rks_add_customer_or_agent made the agent: the currency and the
--      main contact (name, email, tag). Same gate as adding an agent (agents.add.use, Admin always).
--   3. Contacts are tagged Operations, Accounts or Management (his words: "so SOAs go to the Accounts contact. Nothing gets sent
--      automatically"). DATA CHANGE: existing contacts tagged Documentation (or blank) become Operations. Count before applying:
--        select count(*) from agent_contacts c join agents a on a.id = c.agent_id
--         where public.is_rks_tenant(a.tenant_id) and coalesce(c.role, '') not in ('Operations', 'Accounts', 'Management');
-- Rollback: alter table public.agents drop column default_currency; drop function public.rks_agent_add_extras(uuid, text, text, text, text);
--   (the contact tag change is not undone; the old tag was only a label).

alter table public.agents add column if not exists default_currency text not null default 'USD';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'agents_default_currency_ck') then
    alter table public.agents add constraint agents_default_currency_ck check (default_currency ~ '^[A-Z]{3}$');
  end if;
end $$;

create or replace function public.rks_agent_add_extras(p_agent uuid, p_currency text, p_contact_name text, p_email text, p_tag text default 'Operations')
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_cur text := upper(btrim(coalesce(p_currency, '')));
        v_mail text := nullif(btrim(coalesce(p_email, '')), ''); v_tag text := coalesce(nullif(btrim(coalesce(p_tag, '')), ''), 'Operations');
begin
  if auth.uid() is null or v_ten is null or v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate('agents.add.use', v_role = 'admin') then raise exception 'You have not been given permission to add a new agent.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.agents a where a.id = p_agent and a.tenant_id = v_ten) then raise exception 'That agent is not in this company.' using errcode = 'no_data_found'; end if;
  if v_cur !~ '^[A-Z]{3}$' then raise exception 'Pick the agent''s currency.' using errcode = 'check_violation'; end if;
  if v_mail is null or v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Give the main contact''s email.' using errcode = 'check_violation'; end if;
  if v_tag not in ('Operations', 'Accounts', 'Management') then v_tag := 'Operations'; end if;
  perform set_config('app.master_change_apply', '1', true);
  update public.agents set default_currency = v_cur where id = p_agent;
  update public.agent_contacts set is_primary = false where agent_id = p_agent;
  insert into public.agent_contacts (agent_id, name, role, email, is_primary)
  values (p_agent, coalesce(nullif(btrim(coalesce(p_contact_name, '')), ''), split_part(v_mail, '@', 1)), v_tag, v_mail, true);
  perform set_config('app.master_change_apply', '', true);
end $$;
revoke all on function public.rks_agent_add_extras(uuid, text, text, text, text) from public, anon;
grant execute on function public.rks_agent_add_extras(uuid, text, text, text, text) to authenticated;

-- 3. contact tags: three tags only (RKS)
update public.agent_contacts c set role = 'Operations'
  from public.agents a
 where a.id = c.agent_id and public.is_rks_tenant(a.tenant_id) and coalesce(c.role, '') not in ('Operations', 'Accounts', 'Management');
