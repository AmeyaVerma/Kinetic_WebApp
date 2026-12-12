-- 0901 (Duet 1977, Siddharth N7): the same BL number on two ongoing bookings is refused, the same way 0710 refuses a duplicate
-- container number, Line booking no. or Agent booking no. WRITTEN AND PROVED, NOT APPLIED to live.
-- "Ongoing" = not deleted, not test, not closed (lc_closed), status not Closed or Cancelled. Compared ignoring case and spaces.
--   1. the same HBL no. on two ongoing bookings is refused
--   2. the same MBL no. on two ongoing bookings is refused, except inside one consolidation: a parent and its child bookings
--      (and children of the same parent) share the master BL, as they do today
-- Rows that exist today are left alone: the check runs only when an MBL or HBL no. is added or changed, so old data never blocks an
-- unrelated edit. The message names the other booking. Does not need 0710 (its own "ongoing" test is written out here).
-- Screens: the booking page already warns "Also on booking ..." when the MBL or HBL box is left (ff_duplicate_ref, live); after this
-- runs, Save also shows the refusal message.

create or replace function public.guard_bl_no_dup() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  m text := upper(regexp_replace(coalesce(new.mbl_no, ''), '\s', '', 'g'));
  h text := upper(regexp_replace(coalesce(new.hbl_no, ''), '\s', '', 'g'));
  other text;
begin
  -- only an ongoing booking is checked
  if coalesce(new.is_test, false) or new.deleted_at is not null or coalesce(new.lc_closed, false)
     or coalesce(new.workflow_status, '') in ('Closed', 'Cancelled') then
    return new;
  end if;

  if h <> '' and (tg_op = 'INSERT' or upper(regexp_replace(coalesce(old.hbl_no, ''), '\s', '', 'g')) is distinct from h) then
    select f.ref into other from public.ff_shipments f
     where f.tenant_id = new.tenant_id and f.id <> new.id
       and upper(regexp_replace(coalesce(f.hbl_no, ''), '\s', '', 'g')) = h
       and f.deleted_at is null and not coalesce(f.is_test, false) and not coalesce(f.lc_closed, false)
       and coalesce(f.workflow_status, '') not in ('Closed', 'Cancelled')
     order by f.ref limit 1;
    if other is not null then
      raise exception 'HBL no. % is already on the ongoing booking %.', new.hbl_no, other using errcode = 'unique_violation';
    end if;
  end if;

  if m <> '' and (tg_op = 'INSERT' or upper(regexp_replace(coalesce(old.mbl_no, ''), '\s', '', 'g')) is distinct from m) then
    select f.ref into other from public.ff_shipments f
     where f.tenant_id = new.tenant_id and f.id <> new.id
       and upper(regexp_replace(coalesce(f.mbl_no, ''), '\s', '', 'g')) = m
       and f.deleted_at is null and not coalesce(f.is_test, false) and not coalesce(f.lc_closed, false)
       and coalesce(f.workflow_status, '') not in ('Closed', 'Cancelled')
       -- one consolidation shares its master BL
       and f.parent_id is distinct from new.id and new.parent_id is distinct from f.id
       and (f.parent_id is null or f.parent_id is distinct from new.parent_id)
     order by f.ref limit 1;
    if other is not null then
      raise exception 'MBL no. % is already on the ongoing booking %.', new.mbl_no, other using errcode = 'unique_violation';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_bl_no_dup() from public, anon, authenticated;

drop trigger if exists guard_bl_no_dup on public.ff_shipments;
create trigger guard_bl_no_dup before insert or update of mbl_no, hbl_no on public.ff_shipments
  for each row execute function public.guard_bl_no_dup();
