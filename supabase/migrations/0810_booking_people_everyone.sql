-- 0810 (M6 item 85): "People on this booking" lists everyone who acted on it.
-- Before: only the person who created the booking and the Accounts (finance) members.
-- After: one row per colleague, with what they did, in this order of words:
--   Owner (created it), Edited (booking fields), Lifecycle (ticked or unticked a step), Containers, Documents (uploaded or
--   deleted a file, sent the HBL draft), Comments, Work (assigned or gave a to-do on this booking), Invoices (made one), Accounts.
-- Only members of this company who are not customers or agents are listed (a customer's portal answer is not a colleague).
-- The owner comes first, then the most recent actor; finance members who never touched it still show as Accounts, last.
-- Reads ids and names only: no amounts, no booking row.
-- Same signature as 0624, so the screen keeps working. Safe to re-run.

create or replace function public.rks_booking_people(p_ff uuid)
returns table (user_id uuid, name text, role text, why text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_owner uuid; v_created_by uuid;
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  select f.created_by into v_created_by from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t;
  if not found then return; end if;
  select a.actor_id into v_owner from public.audit_log a
   where a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.tenant_id = v_t and a.action = 'INSERT'
   order by a.changed_at limit 1;
  v_owner := coalesce(v_owner, v_created_by);
  return query
  with acts (uid, k, at) as (
    select v_owner, 1, null::timestamptz where v_owner is not null
    union all
    select a.actor_id, 2, a.changed_at from public.audit_log a
     where a.tenant_id = v_t and a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.action <> 'INSERT'
    union all
    select t.ticked_by, 3, t.ticked_at from public.ff_lifecycle_ticks t where t.tenant_id = v_t and t.ff_shipment_id = p_ff
    union all
    select t.unticked_by, 3, t.unticked_at from public.ff_lifecycle_ticks t where t.tenant_id = v_t and t.ff_shipment_id = p_ff and t.unticked_at is not null
    union all
    select a.actor_id, 4, a.changed_at from public.audit_log a
     where a.tenant_id = v_t and a.table_name = 'ff_containers'
       and a.record_id::text in (select c.id::text from public.ff_containers c where c.ff_shipment_id = p_ff)
    union all
    select d.uploaded_by, 5, d.uploaded_at from public.ff_doc_files d where d.tenant_id = v_t and d.ff_shipment_id = p_ff
    union all
    select d.deleted_by, 5, d.deleted_at from public.ff_doc_files d where d.tenant_id = v_t and d.ff_shipment_id = p_ff and d.deleted_at is not null
    union all
    select r.sent_by, 5, r.sent_at from public.ff_hbl_draft_reviews r where r.tenant_id = v_t and r.ff_shipment_id = p_ff
    union all
    select c.author_id, 6, c.created_at from public.record_comments c where c.tenant_id = v_t and c.table_name = 'ff_shipments' and c.record_id = p_ff
    union all
    select w.assignee, 7, w.created_at from public.work_items w where w.tenant_id = v_t and w.ff_shipment_id = p_ff
    union all
    select w.created_by, 7, w.created_at from public.work_items w where w.tenant_id = v_t and w.ff_shipment_id = p_ff
    union all
    select case when i.created_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then i.created_by::uuid end, 8, i.created_at
      from public.invoices i where i.tenant_id = v_t and i.ff_shipment_id = p_ff and i.deleted_at is null
    union all
    select m.user_id, 9, null::timestamptz from public.memberships m join public.profiles p on p.id = m.user_id
     where m.tenant_id = v_t and m.role = 'finance' and p.status = 'Active'
  ),
  per as (
    select a.uid, max(a.at) as last_at, bool_or(a.k = 1) as is_owner, bool_and(a.k = 9) as only_accounts,
           string_agg(distinct a.k::text, ',' order by a.k::text) as ks
      from acts a where a.uid is not null group by a.uid
  )
  select p.id, coalesce(p.name, p.email), m.role,
         (select string_agg(w.word, ' · ' order by w.k)
            from unnest(string_to_array(per.ks, ',')::int[]) k(k)
            join (values (1, 'Owner'), (2, 'Edited'), (3, 'Lifecycle'), (4, 'Containers'), (5, 'Documents'), (6, 'Comments'),
                         (7, 'Work'), (8, 'Invoices'), (9, 'Accounts')) w(k, word) on w.k = k.k)
    from per join public.profiles p on p.id = per.uid
    join public.memberships m on m.user_id = per.uid and m.tenant_id = v_t and m.role not in ('customer', 'agent')
   order by per.is_owner desc, per.only_accounts, per.last_at desc nulls last, 2;
end $$;
revoke all on function public.rks_booking_people(uuid) from public, anon;
grant execute on function public.rks_booking_people(uuid) to authenticated;
