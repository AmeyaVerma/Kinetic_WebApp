-- 4049 (Siddharth, 29 Dec 2026): "make sure debit note for agent is only visible to admins, make the same thing for kinetic": a debit note to an agent that names no tax invoice, made in Invoicing
-- (the rebate note of the Rates form), is read by Admins of its company only, with its lines; and the lines of the notes on an SOA are read in their own company only.
-- Only an Admin can make such a note too, whatever its charge is called.
-- The notes of 4043 were Admin only from the start. Nothing is deleted or moved. After 4048. Undo: 4049_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4049) then raise exception '4049 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4048) then raise exception 'Run 4048 first. Nothing was changed.'; end if;
end $g$;

-- is this party one of the company's agents? Asked as the owner, as staff may not read every agent
create function public._is_agent_party(p_tenant uuid, p_party uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select exists (select 1 from public.agents a where a.party_id = p_party and a.tenant_id = p_tenant)
$f$;
revoke all on function public._is_agent_party(uuid, uuid) from public, anon;
grant execute on function public._is_agent_party(uuid, uuid) to authenticated;

create policy "agent debit notes admin only" on public.invoices as restrictive for select to authenticated
  using ((select public.is_company_admin((select public.auth_tenant_id()))) or doc_kind is distinct from 'Debit Note' or against_invoice_id is not null or not public._is_agent_party(tenant_id, party_id));
create function public.guard_agent_debit_note() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  if new.doc_kind = 'Debit Note' and new.against_invoice_id is null and auth.uid() is not null and public._is_agent_party(new.tenant_id, new.party_id) and not public.is_company_admin(new.tenant_id) then
    raise exception 'Only an Admin can make a debit note to an agent.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $f$;
revoke all on function public.guard_agent_debit_note() from public, anon, authenticated;
create trigger a_agent_debit_note before insert or update of doc_kind, party_id, against_invoice_id on public.invoices for each row execute function public.guard_agent_debit_note();

create policy "soa agent extras own company" on public.soa_agent_extras as restrictive for all to authenticated
  using (tenant_id = (select public.auth_tenant_id())) with check (tenant_id = (select public.auth_tenant_id()));

insert into public._functions_before (migration, signature, body) values (4049, '(done)', 'select 1');
notify pgrst, 'reload schema';
