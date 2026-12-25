-- Undo 2472: rename triggers off; agent_party_link back to RKS only (its 21 Dec text).
begin;
drop trigger if exists zz_sync_party_rename on public.parties;
drop trigger if exists zz_sync_party_gstin on public.parties;
drop trigger if exists zz_sync_port_rename on public.sea_ports;
drop trigger if exists zz_sync_line_rename on public.lines;
drop trigger if exists zz_sync_agent_rename on public.agents;
drop function if exists public.sync_party_rename();
drop function if exists public.sync_party_gstin();
drop function if exists public.sync_port_rename();
drop function if exists public.sync_line_rename();
drop function if exists public.sync_agent_rename();
drop function if exists public.sync_lead_name(text, text, text);
create or replace function public.agent_party_link()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if new.party_id is not null or new.tenant_id is distinct from '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid then return new; end if;
  insert into public.parties (tenant_id, legal_name, display_name, roles, status)
  values (new.tenant_id, new.name, new.name, array['Agent'], 'Active') returning id into v_id;
  new.party_id := v_id;
  return new;
end $$;
commit;
