-- 2160 (Ameya, 20 Dec 2026, task "Make the whole RKS app work well on mobile and desktop", item 4 of the missing-items review,
-- his pick "DO payment check"): on RKS the import step "DO released to CHA" (imp_do_release_cha) is ticked only once the booking is paid.
--   Paid = every customer invoice on the booking (Tax Invoice, or an ERP-made draft) is settled, the same rule as the Paid / Pending /
--   Not invoiced column on the DSR and the Customer sheet (rks_booking_pay_status, 1610/1611).
--   Not paid or no invoice yet: staff are refused with the invoice numbers still open. An Admin can still release with a reason, written in
--   the tick's note (the tick and its note are in the booking history).
-- Skipping the step is not blocked. Kinetic and Fedrex: unchanged (the rule checks the booking's company is RKS). No table changes.

create or replace function public._rks_do_block_reason(p_ff uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_t uuid; v_n integer; v_open text;
begin
  select f.tenant_id into v_t from public.ff_shipments f where f.id = p_ff;
  if v_t is null or not public._rks_tenant(v_t) then return ''; end if;
  with inv as (
    select coalesce(i.erp_ref, i.invoice_no, 'an invoice') as ref, i.invoice_date,
           (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid'
             or (coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) - public._invoice_settled(i.id) <= 0.005
                 and not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))) as paid
      from public.invoices i
     where i.tenant_id = v_t and i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null
       and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
         or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void'))))
  select count(*), string_agg(ref, ', ' order by invoice_date, ref) filter (where not paid) into v_n, v_open from inv;
  if v_n = 0 then return 'No invoice is raised on this booking yet.'; end if;
  if v_open is not null then return 'Payment is still pending on ' || v_open || '.'; end if;
  return '';
end $$;
revoke all on function public._rks_do_block_reason(uuid) from public, anon, authenticated;

-- what the lifecycle shows before the tick: '' when the DO can go, else why not (invoice numbers only, never amounts)
create or replace function public.rks_do_release_block(p_ff uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if p_ff is null or public.auth_tenant_id() is null then return ''; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = public.auth_tenant_id()) then return ''; end if;
  if exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('customer', 'agent')) then return ''; end if;
  return public._rks_do_block_reason(p_ff);
end $$;
revoke all on function public.rks_do_release_block(uuid) from public, anon;
grant execute on function public.rks_do_release_block(uuid) to authenticated;

create or replace function public.ff_do_payment_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_code text; v_why text;
begin
  if new.skipped then return new; end if;
  select code into v_code from public.lifecycle_steps where id = new.step_id;
  if v_code is distinct from 'imp_do_release_cha' then return new; end if;
  v_why := public._rks_do_block_reason(new.ff_shipment_id);
  if v_why = '' then return new; end if;
  if public.is_admin() and length(trim(coalesce(new.note, ''))) >= 3 then
    if new.note not ilike 'Released without full payment:%' then new.note := 'Released without full payment: ' || trim(new.note); end if;
    return new;
  end if;
  if public.is_admin() then
    raise exception 'DO not released. % Give a reason to release it anyway.', v_why using errcode = 'restrict_violation';
  end if;
  raise exception 'DO not released. % The DO goes to the CHA once the booking is paid; an Admin can release it with a reason.', v_why using errcode = 'restrict_violation';
end $$;

drop trigger if exists aa_do_payment_guard on public.ff_lifecycle_ticks;
create trigger aa_do_payment_guard before insert on public.ff_lifecycle_ticks
  for each row execute function public.ff_do_payment_guard();
