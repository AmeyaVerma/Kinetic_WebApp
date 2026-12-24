/* Kinetic: "Block the DO on this tab until every invoice is paid, with an admin release and reason, the same as the DO desk" (Siddharth, 24 Dec; "put the do block live").
   A Delivery Order cannot be generated from the booking's Documents tab before that, on the screen or in the database. */
/* the DO's payment rule in one place: the DO desk's own (kl_do_problem), without its paperwork checks */
create or replace function public.kl_do_payment_problem(p_booking uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare b record; v text; n int; v_refs text;
begin
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() then return 'Booking not found.'; end if;
  if not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then return null; end if;
  v := public.kl_bl_release_problem(p_booking);
  if v is not null then return replace(replace(v, 'The Original or telex release BL goes out', 'The DO goes out'), 'the Original or telex release BL goes out', 'the DO goes out'); end if;
  if exists (select 1 from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id) then return null; end if;
  select count(*), string_agg(coalesce(i.erp_ref, i.invoice_no, 'proforma'), ', ') into n, v_refs from public.invoices i where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind in ('Proforma', 'Debit Note')
     and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid' and i.deleted_at is null and not coalesce(i.is_test, false);
  if n > 0 then return n || case when n = 1 then ' invoice is' else ' invoices are' end || ' not paid yet (' || v_refs || '). The DO goes out once every invoice on the booking is paid. Only an Admin can release it earlier, with a reason.'; end if;
  return null;
end $$;
revoke all on function public.kl_do_payment_problem(uuid) from public, anon; grant execute on function public.kl_do_payment_problem(uuid) to authenticated;

create or replace function public.tg_kl_do_doc_paid() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.doc_type <> 'do' then return new; end if;
  v := public.kl_do_payment_problem(new.booking_id);
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  return new;
end $$;
revoke all on function public.tg_kl_do_doc_paid() from public, anon, authenticated;
create or replace trigger ac_kl_do_doc_paid before insert on public.document_versions for each row execute function public.tg_kl_do_doc_paid();

/* staff can also ask for a release when only the DO is held (a proforma or debit note unpaid): it used to answer "Nothing is holding the release" */
do $x$ declare d text := pg_get_functiondef('public.kl_request_release(uuid, text)'::regprocedure); a text := 'if public.kl_bl_release_problem(p_booking) is null then'; begin
  if position(a in d) = 0 then raise exception '3180: kl_request_release is not as expected'; end if;
  execute replace(d, a, 'if public.kl_bl_release_problem(p_booking) is null and public.kl_do_payment_problem(p_booking) is null then'); end $x$;
