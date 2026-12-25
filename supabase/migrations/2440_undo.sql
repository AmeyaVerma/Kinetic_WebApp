-- 2440 undo: puts back the 0410/0411 invoice and bill functions and drops what 2440 added. Data typed into the new columns is lost.
-- Run only on Siddharth's word. After this, run 0562 (invoice trigger), 0410 (cfs_save_invoice), 0403 (cfs_issue_invoice) and 0411 (cfs_save_bill) again to restore the old functions.
begin;
drop function if exists public.cfs_delete_invoice(uuid, text);
drop function if exists public.cfs_restore_invoice(uuid);
drop function if exists public.cfs_save_note(jsonb, jsonb);
drop function if exists public.cfs_decide_bill(uuid, text, text);
drop function if exists public.cfs_master_remove(text, uuid, text);
drop function if exists public.cfs_master_review(text, uuid, text, text);
drop function if exists public.cfs_master_merge(text, uuid, uuid);
drop function if exists public.cfs_master_uses(text, uuid);
drop table if exists public.cfs_note_lines;
drop table if exists public.cfs_bill_payments;
drop trigger if exists cfs_charge_gst_guard on public.cfs_charges;
do $$ declare tb text; begin
  foreach tb in array array['cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_charges'] loop
    execute format('drop trigger if exists %I on public.%I', tb || '_review', tb);
    execute format('drop trigger if exists %I on public.%I', tb || '_review_guard', tb);
  end loop;
end $$;
drop function if exists public.cfs_master_added();
drop function if exists public.cfs_master_review_guard();
drop function if exists public.cfs_charge_gst_guard();
drop trigger if exists cfs_bill_payment_before on public.cfs_bill_payments;
drop function if exists public.cfs_bill_payment_before();
drop function if exists public.cfs_bill_payments_sync();
drop function if exists public.cfs_note_line_guard();
alter table public.cfs_bills drop constraint if exists cfs_bills_status_chk;
update public.access_catalogue set label = 'Masters: refresh from Zoho' where key = 'cfs.masters.use';
commit;
