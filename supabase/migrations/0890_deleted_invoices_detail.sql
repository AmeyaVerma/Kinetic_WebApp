-- 0890 (Siddharth 98): deleted invoices show who deleted them and which booking; the reason is a pick-list plus a note.
-- File only: NOT applied. Run by Ameya when he chooses, as one transaction (the file has no begin/commit so its proof can wrap it).
-- 1. list_deleted_invoices_detail(): the rows of list_deleted_invoices() plus deleted_by and the booking number.
--    Same access as list_deleted_invoices() after 0281 (acc.invoice.restore.use, own company, made in the ERP, last 30 days).
-- 2. delete_invoice(): same rules as now (0163 + the 0281 gate), and the reason must now be at least 5 characters (a one-word "ADMIN" is refused;
--    the screen sends "<picked reason>: <note>").
-- Until this runs, the Deleted tab falls back to list_deleted_invoices() and shows "—" for Deleted by and Booking.

create or replace function public.list_deleted_invoices_detail()
returns table (id uuid, number text, doc_kind text, party_name text, currency text, grand_total numeric,
               deleted_at timestamptz, delete_reason text, deleted_by text, booking_ref text, ff_shipment_id uuid)
language sql stable security definer set search_path to 'public' as $$
  select i.id, coalesce(i.erp_ref, i.invoice_no), i.doc_kind, i.party_name, i.currency, i.grand_total, i.deleted_at, i.delete_reason,
         nullif(i.deleted_by, ''),
         coalesce((select f.ref from public.ff_shipments f where f.id = i.ff_shipment_id),
                  (select b.booking_ref from public.bookings b where b.id = i.booking_id)),
         i.ff_shipment_id
    from public.invoices i
   where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.deleted_at is not null and i.deleted_at > now() - interval '30 days'
     and public.acc_gate('acc.invoice.restore.use', public.auth_role() in ('admin', 'finance'))
   order by i.deleted_at desc
$$;
revoke all on function public.list_deleted_invoices_detail() from public, anon;
grant execute on function public.list_deleted_invoices_detail() to authenticated;

-- delete_invoice was patched in place by 0281 (acc_gate). Patch the live definition again instead of rewriting it, so that
-- gate stays: one line is added after the "give the reason" check. Running this twice changes nothing.
do $do$
declare def text := pg_get_functiondef('public.delete_invoice(uuid,text)'::regprocedure);
begin
  if position('length(trim(p_reason)) < 5' in def) = 0 then
    def := replace(def,
      $a$if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for deleting this invoice.' using errcode = 'restrict_violation'; end if;$a$,
      $b$if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for deleting this invoice.' using errcode = 'restrict_violation'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Pick a reason from the list and add a short note.' using errcode = 'restrict_violation'; end if;$b$);
    if position('length(trim(p_reason)) < 5' in def) = 0 then raise exception '0890: delete_invoice did not match; nothing changed.'; end if;
    execute def;
  end if;
end $do$;
