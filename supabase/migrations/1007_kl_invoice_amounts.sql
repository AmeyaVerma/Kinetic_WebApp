-- 1007  Kinetic Line: invoices on NVOCC bookings (K07). The invoice chain itself is main's, unchanged (proforma KLPF,
-- tax invoice KLINV locked on issue, credit and debit notes KLCN / KLDN, Zoho push once, read back; numbering 0309).
-- What 1007 adds, Kinetic NVOCC only:
--   * Invoice amounts on an NVOCC booking are for kl_sees_amounts() (Admin or the kl.amounts.view tick), in the
--     database: a RESTRICTIVE policy on invoices and invoice_lines, ANDed with main's policies. RKS, Fedrex and
--     Kinetic's freight forwarding (KLF, RKS rules) are untouched; portal customers keep main's rule.
--   * Operations see status only: kl_invoice_status(booking) returns number, kind, status, Zoho stage and paid, never
--     an amount.
--   * kl_zoho_state(): whether Zoho is connected for the company (Kinetic waits on its own Zoho organisation), for
--     the K07 sync card. No secret or org detail is returned.
-- Checked before the RLS change: no security-invoker function or view of main reads invoices for a Kinetic NVOCC
-- booking (the invoker functions that do are RKS-only reports; tracker_view does not read invoices).
-- DRAFT for Siddharth. Not run on Supabase. Needs 1000, 1001.

create or replace function public.kl_nvocc_booking(p_booking uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.bookings b where b.id = p_booking and b.module = 'nvocc' and public.kl_tenant(b.tenant_id))
$$;
revoke all on function public.kl_nvocc_booking(uuid) from public, anon;
grant execute on function public.kl_nvocc_booking(uuid) to authenticated;

create or replace function public.kl_invoice_amount_ok(p_invoice uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select i.booking_id is null or not public.kl_nvocc_booking(i.booking_id) from public.invoices i where i.id = p_invoice), true)
      or public.kl_sees_amounts()
      or public.portal_kind() is not null
$$;
revoke all on function public.kl_invoice_amount_ok(uuid) from public, anon;
grant execute on function public.kl_invoice_amount_ok(uuid) to authenticated;

drop policy if exists "kl nvocc invoice amounts" on public.invoices;
create policy "kl nvocc invoice amounts" on public.invoices as restrictive for all to authenticated
  using (booking_id is null or not public.kl_tenant(tenant_id) or public.kl_sees_amounts() or (select public.portal_kind()) is not null or not public.kl_nvocc_booking(booking_id))
  with check (booking_id is null or not public.kl_tenant(tenant_id) or public.kl_sees_amounts() or not public.kl_nvocc_booking(booking_id));

drop policy if exists "kl nvocc invoice line amounts" on public.invoice_lines;
create policy "kl nvocc invoice line amounts" on public.invoice_lines as restrictive for all to authenticated
  using (public.kl_invoice_amount_ok(invoice_id))
  with check (public.kl_invoice_amount_ok(invoice_id));

-- Status only, for everyone who can read NVOCC bookings. Customer invoices (AR) and their notes; no amount.
create or replace function public.kl_invoice_status(p_booking uuid)
returns table (id uuid, number text, doc_kind text, status text, locked_at timestamptz, created_at timestamptz,
               zoho_stage text, zoho_number text, paid boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not (public.can_read_nvocc() and public.kl_nvocc_booking(p_booking)
          and exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = public.auth_tenant_id())) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  select i.id, coalesce(i.erp_ref, i.invoice_no, i.zoho_invoice_number), i.doc_kind, i.status, i.locked_at, i.created_at,
         case when i.zoho_invoice_id is null then case when i.zoho_last_error is not null then 'Push failed' else 'Not pushed' end
              when coalesce(i.zoho_status, '') in ('', 'draft', 'Draft') then 'Pushed as draft'
              else 'Issued in Zoho' end,
         i.zoho_invoice_number,
         (i.paid_at is not null or i.status = 'Paid' or coalesce(i.zoho_status, '') = 'Paid')
    from public.invoices i
   where i.booking_id = p_booking and i.tenant_id = public.auth_tenant_id() and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false)
   order by i.created_at;
end $$;
revoke all on function public.kl_invoice_status(uuid) from public, anon;
grant execute on function public.kl_invoice_status(uuid) to authenticated;

create or replace function public.kl_zoho_state() returns table (connected boolean, last_status_read_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select coalesce(z.connected, false), z.last_status_read_at
    from (select 1) one left join public.zoho_connections z on z.tenant_id = public.auth_tenant_id()
   where public.can_read_nvocc()
$$;
revoke all on function public.kl_zoho_state() from public, anon;
grant execute on function public.kl_zoho_state() to authenticated;
