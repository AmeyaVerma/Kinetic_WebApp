-- The agent's real link to its party record (replaces matching by name on the Invoices & bills tab).
-- An agent may be linked to one party of its OWN company; a party belongs to at most one agent.

alter table public.agents add column if not exists party_id uuid references public.parties(id) on delete set null;
create unique index if not exists agents_party_id_key on public.agents (party_id) where party_id is not null;

create or replace function public.check_agent_party() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare p_tenant uuid;
begin
  if new.party_id is null then return new; end if;
  select tenant_id into p_tenant from public.parties where id = new.party_id;
  if not found then raise exception 'That party does not exist.' using errcode = 'no_data_found'; end if;
  if p_tenant is distinct from new.tenant_id then
    raise exception 'That party belongs to another company. An agent can be linked only to a party of its own company.' using errcode = 'restrict_violation';
  end if;
  return new;
end $fn$;
drop trigger if exists aa_check_agent_party on public.agents;
create trigger aa_check_agent_party before insert or update of party_id, tenant_id on public.agents for each row execute function public.check_agent_party();

-- Invoices & bills of an agent: the linked party only, never a name match. No link, no rows.
create or replace function public.agent_invoices(p_agent uuid) returns table (
  id uuid, doc_kind text, type text, reference text, invoice_date date, booking_ref text, currency text,
  subtotal numeric, tax_total numeric, grand_total numeric, status text, zoho_status text)
language plpgsql stable security definer set search_path to 'public' as $fn$
declare a public.agents%rowtype;
begin
  if public.auth_role() not in ('admin', 'finance') then
    raise exception 'Only Admin and Finance can see an agent''s invoices and bills.' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.agents where agents.id = p_agent and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if a.party_id is null then return; end if;
  return query
    select i.id, i.doc_kind, i.type, coalesce(i.zoho_invoice_number, i.erp_ref, i.invoice_no), i.invoice_date, s.ref, i.currency,
           i.subtotal, i.tax_total, coalesce(i.grand_total, i.total_inr, i.subtotal), i.status, i.zoho_status
      from public.invoices i
      left join public.ff_shipments s on s.id = i.ff_shipment_id
     where i.tenant_id = public.auth_tenant_id() and i.deleted_at is null and i.party_id = a.party_id
     order by i.invoice_date desc, i.created_at desc;
end $fn$;
revoke all on function public.agent_invoices(uuid) from public, anon;
grant execute on function public.agent_invoices(uuid) to authenticated;
