-- 3220 (Siddharth, 24 Dec 2026: "yes, make it fully optional, keep the note"). On RKS and Kinetic a missing TDS declaration no longer holds anything back:
-- the invoice becomes Paid, the Tax Invoice can be made, viewed, printed and published. This replaces the block of 19 Dec (1520, 1611) and his own rule of this
-- morning. Payment in full, the UTR and the payment advice are still needed. "TDS declaration not received" stays on the invoice, the booking and the report until
-- it is uploaded. Companies without the pay-first rules (Fedrex) keep the old hold.

-- does the missing declaration HOLD the invoice?
create or replace function public._tds_letter_pending(p_tenant uuid, p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select not public._rks_pay_rules(p_tenant) and public._tds_job_cut(p_tenant, p_ff, p_booking) and not public._tds_letter_in(p_tenant, p_ff, p_booking)
$$;

-- the note: TDS was cut on this invoice and no declaration is in. It stops nothing.
create or replace function public._tds_not_received(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.invoices i where i.id = p_inv and i.type = 'AR' and i.deleted_at is null and i.tds_letter is null
                    and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0)
                    and not public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id))
$$;
revoke all on function public._tds_not_received(uuid) from public, anon, authenticated;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._rks_pay_missing(uuid)', $a$  if public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)
     or (i.ff_shipment_id is null and i.booking_id is null and i.tds_letter is null and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0)) then m := m || 'TDS declaration pending'::text; end if;
$a$, $b$  -- 3220: the TDS declaration is optional; its note comes from _tds_not_received
$b$],
    array['public.record_receipt(uuid,date,numeric,text,text,numeric,text,text,text,text)', $a$'tds_letter_pending', v_tds > 0 and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))$a$, $b$'tds_letter_pending', v_tds > 0 and public._tds_not_received(i.id))$b$],
    array['public.rks_pay_gaps(boolean)', $a$public._rks_pay_missing(i.id) as miss$a$, $b$public._rks_pay_missing(i.id) || case when public._tds_not_received(i.id) then array['TDS declaration pending'] else '{}'::text[] end as miss$b$],
    array['public.rks_pay_gaps(boolean)', $a$       and ((i.doc_kind = 'Tax Invoice' and$a$, $b$       and ((i.doc_kind = 'Tax Invoice' and public._tds_not_received(i.id) and coalesce(i.status, '') not in ('Cancelled', 'Void')) -- 3220: paid ones too, until it is in
         or (i.doc_kind = 'Tax Invoice' and$b$],
    array['public.create_tax_invoice(uuid)', $a$ (and the TDS declaration if TDS was cut)$a$, '']
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3220: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
