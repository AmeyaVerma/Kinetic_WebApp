-- 0567 (Siddharth answer 9): the Agents master and the Parties "Agent" tag stay in step.
-- 1. each RKS agent with no party gets a party (roles = Agent) and is linked to it; 2. a new agent does the same, at once.
begin;

create or replace function public.agent_party_link() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if new.party_id is not null or new.tenant_id is distinct from '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid then return new; end if;
  insert into public.parties (tenant_id, legal_name, display_name, roles, status)
  values (new.tenant_id, new.name, new.name, array['Agent'], 'Active') returning id into v_id;
  new.party_id := v_id;
  return new;
end $$;
drop trigger if exists agent_party_link_trg on public.agents;
create trigger agent_party_link_trg before insert on public.agents for each row execute function public.agent_party_link();

do $do$
declare a record; v_id uuid;
begin
  for a in select id, tenant_id, name from public.agents where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and party_id is null loop
    insert into public.parties (tenant_id, legal_name, display_name, roles, status) values (a.tenant_id, a.name, a.name, array['Agent'], 'Active') returning id into v_id;
    update public.agents set party_id = v_id where id = a.id;
  end loop;
end $do$;

commit;
