-- 0943 (bug list 13 Dec #4 and #43): an Admin can mark a booking (and, if asked, its booking party) as TEST data.
-- NOT APPLIED. Run only on Ameya's yes. Screens keep working before it is applied: the "Mark as test booking"
-- item in the booking's More menu says the file is needed and changes nothing.
--
-- Why not a delete: 0229 decided that a booking is never deleted (trigger aa_guard_no_booking_delete). The one
-- sanctioned way to remove test rows is the go-live "Clear test data", which removes rows flagged is_test. So a
-- test booking made on the live site is FLAGGED here; Reports, Customers and the Bin test-data check already leave
-- out or count flagged rows, and Clear test data removes them at go-live. Nothing is deleted by this file.
--
-- Rules: Admin of the booking's own company only; a reason is required; a booking with an issued (non-draft) tax
-- invoice, credit or debit note is refused, because a real document may hang off it; child (consolidation) bookings
-- follow their parent. Unmarking (p_test = false) is allowed with a reason, for a booking marked by mistake.

create or replace function public.mark_booking_test(p_id uuid, p_test boolean, p_reason text, p_party_too boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  s public.ff_shipments%rowtype; v_n int; v_party int := 0;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.' using errcode = 'check_violation'; end if;
  select * into s from public.ff_shipments where id = p_id;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.tenant_id is distinct from public.auth_tenant_id() or public.auth_role() <> 'admin' then
    raise exception 'Only an Admin of this company can mark a booking as test.' using errcode = 'insufficient_privilege';
  end if;
  if p_test and exists (select 1 from public.invoices i where i.ff_shipment_id = p_id and i.deleted_at is null and not coalesce(i.is_test, false)
                          and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void')) then
    raise exception 'This booking has an issued invoice or note. Cancel it first; a booking with a real document cannot be marked as test.' using errcode = 'restrict_violation';
  end if;
  update public.ff_shipments set is_test = p_test where id = p_id or parent_id = p_id;
  get diagnostics v_n = row_count;
  if p_party_too and p_test then
    -- only a party that no real (non-test) booking of this company uses
    update public.parties p set is_test = true
     where p.id in (s.booking_party_id, s.customer_id) and p.tenant_id = s.tenant_id
       and not exists (select 1 from public.ff_shipments o where (o.booking_party_id = p.id or o.customer_id = p.id or o.shipper_party_id = p.id or o.consignee_party_id = p.id)
                         and not coalesce(o.is_test, false) and o.id <> p_id and o.parent_id is distinct from p_id);
    get diagnostics v_party = row_count;
  end if;
  -- the reason stays on the booking's Comments tab (the row update itself is written to audit_log by the existing triggers)
  insert into public.record_comments (tenant_id, table_name, record_id, author_id, author_name, body)
  values (s.tenant_id, 'ff_shipments', p_id, auth.uid(), (select coalesce(name, email) from public.profiles where id = auth.uid()),
          left(case when p_test then 'Marked as TEST data: ' else 'Test mark removed: ' end || trim(p_reason), 4000));
  return jsonb_build_object('bookings', v_n, 'parties', v_party);
end $$;

revoke all on function public.mark_booking_test(uuid, boolean, text, boolean) from public, anon;
grant execute on function public.mark_booking_test(uuid, boolean, text, boolean) to authenticated;
