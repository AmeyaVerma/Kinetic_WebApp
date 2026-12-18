-- 0562 Full check #10 (TEST 9, 11 Dec): at Fedrex an invoice could be inserted straight as "issued".
-- The rule is in 0403: cfs_invoices_before (BEFORE INSERT OR UPDATE) sets status = 'draft' on every insert, and only cfs_issue_invoice()
-- moves a draft to issued. The repo has it, so the live database is most likely missing the trigger (or holds an older function).
-- This file puts the rule back exactly as 0403 wrote it and adds one more line: an insert that asks for any status other than draft
-- is refused with a message, rather than silently turned into a draft. Re-running it is harmless. Not applied to the live database.
--
-- Before applying, this shows whether the trigger is there:
--   select tgname, tgenabled from pg_trigger where tgrelid = 'public.cfs_invoices'::regclass and not tgisinternal;
begin;

create or replace function public.cfs_invoice_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.status, 'draft') <> 'draft' then raise exception 'A new invoice starts as a draft. It is issued only through the Issue step.'; end if;
    new.status := 'draft';
  end if;
  if tg_op = 'UPDATE' then
    if old.status = 'draft' and new.status = 'issued' and coalesce(current_setting('cfs.inv_issue', true), '') <> '1' then raise exception 'An invoice is issued only through the Issue step.'; end if;
    if old.status = 'draft' and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' and (new.subtotal <> old.subtotal or new.cgst <> old.cgst or new.sgst <> old.sgst or new.igst <> old.igst or new.total <> old.total or new.gst_mode <> old.gst_mode) then raise exception 'Draft amounts change only by saving the draft.'; end if;
    if old.status in ('issued', 'cancelled') and new.status = 'draft' then raise exception 'An issued invoice cannot go back to draft.'; end if;
    if old.status = 'cancelled' and new.status <> 'cancelled' then raise exception 'A cancelled invoice stays cancelled.'; end if;
    if old.status in ('issued', 'cancelled') and (new.invoice_no <> old.invoice_no or new.partner_code <> old.partner_code or new.customer_name <> old.customer_name or new.customer_gstin is distinct from old.customer_gstin
       or new.gst_mode <> old.gst_mode or new.subtotal <> old.subtotal or new.cgst <> old.cgst or new.sgst <> old.sgst or new.igst <> old.igst or new.total <> old.total or new.job_order_id is distinct from old.job_order_id or new.sac <> old.sac) then
      raise exception 'An issued invoice cannot be changed. Cancel it with a reason or raise a note.';
    end if;
    if new.status = 'cancelled' and old.status <> 'cancelled' and coalesce(new.cancel_reason, '') = '' then raise exception 'A reason is needed to cancel an invoice.'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists cfs_invoices_before on public.cfs_invoices;
create trigger cfs_invoices_before before insert or update on public.cfs_invoices for each row execute function public.cfs_invoice_before();

commit;
