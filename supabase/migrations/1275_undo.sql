-- Undo 1275: puts the IEC / GSTIN first-booking check back, drops the invoice GSTIN check and the "no GSTIN confirmed" columns.
drop trigger if exists ab_guard_invoice_party_gstin on public.invoices;
drop function if exists public.guard_invoice_party_gstin();
drop function if exists public.party_gstin_gap(uuid);
drop trigger if exists parties_gst_none_confirm on public.parties;
drop function if exists public.parties_gst_none_confirm();
alter table public.parties drop column if exists gst_none_confirmed_by;
alter table public.parties drop column if exists gst_none_confirmed_at;

do $do$
declare
  v_mark constant text := E'      -- 1275: no IEC / GSTIN check on a booking any more (GSTIN is checked when an invoice is made)\n';
  v_tail constant text := $t$ and o.deleted_at is null) then
        if v_indian and (coalesce(trim(v_party.iec), '') = '' or coalesce(trim(v_party.gstin), '') = '') then
          raise exception 'IEC and GSTIN are needed before the first booking. Admin can add the customer without them, with a reason.' using errcode = 'restrict_violation';
        elsif not v_indian and (coalesce(trim(v_party.country), '') = '' or (coalesce(trim(v_party.tax_id), '') = '' and coalesce(trim(v_party.gstin), '') = '' and coalesce(trim(v_party.iec), '') = '')) then
          raise exception 'A foreign customer needs its country and its tax or company ID before the first booking. Admin can add the customer without them, with a reason.' using errcode = 'restrict_violation';
        end if;
      end if;
$t$;
  v_def text;
begin
  v_def := pg_get_functiondef('public.guard_ff_new_booking()'::regprocedure);
  if strpos(v_def, v_mark) > 0 then
    execute replace(v_def, v_mark, $h$      if coalesce(trim(v_party.iec_gstin_waiver), '') = '' and not exists (select 1 from public.ff_shipments o where o.booking_party_id = new.booking_party_id and o.id <> new.id$h$ || v_tail);
  end if;
  v_def := pg_get_functiondef('public._booking_reuse_apply(uuid,jsonb,text,text,timestamptz,uuid,boolean)'::regprocedure);
  if strpos(v_def, v_mark) > 0 then
    execute replace(v_def, v_mark, $h$      if coalesce(trim(v_party.iec_gstin_waiver), '') = '' and not exists (select 1 from public.ff_shipments o where o.booking_party_id = v_party.id and o.id <> s.id$h$ || v_tail);
  end if;
end $do$;
