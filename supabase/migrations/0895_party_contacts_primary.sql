-- 0895 (Siddharth 126): a customer's contacts carry a phone, a department and one primary contact.
-- File only: NOT applied. No begin/commit inside, so the rolled-back proof can wrap it.
-- The RKS customer Contacts tab now keeps contacts in party_authorized_persons (the same people the Parties master shows),
-- which already has contact_number (phone). This adds the department and the primary flag, with at most one primary per party.
-- Until this runs, the tab saves name, email, phone and designation, and the primary toggle says it waits for this file.

alter table public.party_authorized_persons
  add column if not exists department text,
  add column if not exists is_primary boolean not null default false;
create unique index if not exists party_authorized_persons_one_primary on public.party_authorized_persons (party_id) where is_primary;

-- make one contact primary and clear the others, in one step (RLS on the table still decides who may change it)
create or replace function public.set_primary_contact(p_contact uuid) returns void
language plpgsql security invoker set search_path to 'public' as $$
declare v_party uuid;
begin
  select party_id into v_party from public.party_authorized_persons where id = p_contact;
  if v_party is null then raise exception 'Contact not found.'; end if;
  update public.party_authorized_persons set is_primary = false where party_id = v_party and is_primary and id <> p_contact;
  update public.party_authorized_persons set is_primary = true where id = p_contact;
end $$;
revoke all on function public.set_primary_contact(uuid) from public, anon;
grant execute on function public.set_primary_contact(uuid) to authenticated;
