/* "Keep the payment rule" (Siddharth), on Kinetic too: the Lifecycle ticks "DO released" and "HBL released" of an NVOCC booking wait until every invoice made on it is paid.
   An Admin's release with a reason (release_overrides, the Release card on the booking) opens them. Skipping or unticking is not touched. NOT APPLIED until he says yes. */
create or replace function public.tg_kl_release_paid() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare n int; v_refs text;
begin
  if new.key not in ('lc_do_released', 'lc_hbl_released') or new.completed_at is null or (tg_op = 'UPDATE' and old.completed_at is not null) then return new; end if;
  if exists (select 1 from public.release_overrides o where o.booking_id = new.booking_id) then return new; end if;
  select count(*), string_agg(coalesce(i.erp_ref, i.invoice_no, 'invoice'), ', ' order by i.created_at) into n, v_refs from public.invoices i
   where i.booking_id = new.booking_id and i.type = 'AR' and i.made_in_erp and i.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note') and i.deleted_at is null and not coalesce(i.is_test, false)
     and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid';
  if n = 0 then return new; end if;
  raise exception '% not released. % not paid yet: %. It can be ticked once the booking is paid; an Admin can release it with a reason.', case new.key when 'lc_do_released' then 'DO' else 'HBL' end, case when n = 1 then '1 invoice is' else n || ' invoices are' end, v_refs using errcode = 'restrict_violation';
end $$;
revoke all on function public.tg_kl_release_paid() from public, anon, authenticated;
create or replace trigger a3_kl_release_paid before insert or update of completed_at on public.booking_milestones for each row execute function public.tg_kl_release_paid();
