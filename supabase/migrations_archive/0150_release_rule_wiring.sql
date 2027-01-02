-- Release rule wired to the BL and the RKS Delivery Order (REQ-177). The rule itself is release_blocked_reason()
-- from 0147: an unpaid ERP Tax Invoice on the booking or shipment blocks release, and an Admin override with a reason lifts it.

-- BL: issuing an Original BL (and so its scan copy and surrender, which are made from an issued BL) is refused
-- while the booking has an unpaid Tax Invoice. The reason comes back through the same function the screen already calls.
create or replace function public.booking_issue_problem(p_booking uuid, p_for text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_h jsonb; v_rel text;
begin
  select * into b from public.bookings where id = p_booking;
  if not found then return null; end if;

  if p_for = 'BL' then
    if b.costing_later then
      return 'This booking is marked "Costing later". Enter the charges and clear that tick before issuing the BL.';
    end if;
    if not exists (select 1 from public.booking_charges c where c.booking_id = b.id and coalesce(c.amount, 0) > 0) then
      return 'Add at least one charge line with an amount (or mark the booking "Costing later" and finish costing before issuing the BL).';
    end if;
    v_rel := public.release_blocked_reason(b.id, null);
    if v_rel is not null then return v_rel; end if;
  end if;

  if p_for = 'CRO' and b.depot_id is null then
    return 'Choose the Empty Pickup Depot before issuing the CRO.';
  end if;

  if b.hazmat_status = 'Haz' then
    v_h := coalesce(b.hazmat_details, '{}'::jsonb);
    if coalesce(trim(v_h ->> 'unNo'), '') = '' or coalesce(trim(v_h ->> 'imoClass'), '') = '' then
      return 'Hazardous cargo needs the UN number and IMO class before documents are issued.';
    end if;
    if coalesce(trim(b.msds_path), '') = '' then
      return 'Hazardous cargo needs the MSDS uploaded before documents are issued.';
    end if;
  end if;
  if b.cargo_class = 'Reefer' and (b.reefer_set_temp_c is null or coalesce(trim(b.reefer_ventilation), '') = '') then
    return 'Reefer cargo needs the set temperature and ventilation before documents are issued.';
  end if;
  if b.cargo_class = 'Oversize' and (coalesce(b.oversize_length_cm, 0) <= 0 or coalesce(b.oversize_width_cm, 0) <= 0 or coalesce(b.oversize_height_cm, 0) <= 0) then
    return 'Oversize cargo needs length, width and height before documents are issued.';
  end if;
  return null;
end $$;

-- RKS: the Delivery Order (and the DO to the CHA) cannot be issued while a Tax Invoice of the shipment is unpaid.
create or replace function public.guard_ff_do_release() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare v text;
begin
  if new.do_issued and not coalesce(old.do_issued, false) then
    v := public.release_blocked_reason(null, new.id);
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $fn$;
drop trigger if exists zz_guard_ff_do_release on public.ff_shipments;
create trigger zz_guard_ff_do_release before update of do_issued on public.ff_shipments for each row execute function public.guard_ff_do_release();
