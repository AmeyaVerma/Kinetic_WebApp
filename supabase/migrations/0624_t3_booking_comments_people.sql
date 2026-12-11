-- T3 15 Comments (redesign). Not applied by T3: Ameya applies it.
-- 1. rks_booking_comments(p_ff): the booking's comments with each author's role (comments themselves are unchanged: add_record_comment
--    still writes them and notifies everyone @mentioned).
-- 2. rks_booking_people(p_ff): who is on this booking: the owner (the person who created it) and Accounts (active Finance members).
--    No sales owner, on purpose.

create or replace function public.rks_booking_comments(p_ff uuid)
returns table (id uuid, author_id uuid, author_name text, author_role text, body text, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t) then return; end if;
  return query
  select c.id, c.author_id, c.author_name, m.role, c.body, c.created_at
    from public.record_comments c
    left join public.memberships m on m.user_id = c.author_id and m.tenant_id = v_t
   where c.tenant_id = v_t and c.table_name = 'ff_shipments' and c.record_id = p_ff
   order by c.created_at;
end $$;
revoke all on function public.rks_booking_comments(uuid) from public, anon;
grant execute on function public.rks_booking_comments(uuid) to authenticated;

create or replace function public.rks_booking_people(p_ff uuid)
returns table (user_id uuid, name text, role text, why text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_owner uuid;
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t) then return; end if;
  select a.actor_id into v_owner from public.audit_log a
   where a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.tenant_id = v_t and a.action = 'INSERT'
   order by a.changed_at limit 1;
  return query
  select p.id, coalesce(p.name, p.email), m.role, 'Owner'::text
    from public.profiles p join public.memberships m on m.user_id = p.id and m.tenant_id = v_t
   where p.id = v_owner
  union all
  select p.id, coalesce(p.name, p.email), m.role, 'Accounts'::text
    from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = v_t and m.role = 'finance' and p.status = 'Active' and p.id is distinct from v_owner;
end $$;
revoke all on function public.rks_booking_people(uuid) from public, anon;
grant execute on function public.rks_booking_people(uuid) to authenticated;
