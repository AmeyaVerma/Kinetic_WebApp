-- Undo of 2970. Run 2960 again afterwards for ff_invoice_step_mark, ff_invoice_step_add, _ff_invoice_rows_sync, tg_invoice_rows_sync and the two invoice triggers, 2920 for sales_yet_to_make.
drop policy if exists "nvocc invoice files insert" on storage.objects;
drop trigger if exists zz_kl_invoice_ticked on public.booking_milestones;
drop function if exists public.kl_invoice_steps_list(uuid), public.kl_line_invoice_add(uuid, text, text, text, text, text, uuid), public.kl_invoice_step_tick(uuid, text, date), public.tg_kl_invoice_ticked(), public._bk_invoice_may(uuid), public._kl_inv_kind(text);
delete from public.ff_invoice_steps where booking_id is not null;
drop index if exists public.sales_purchase_docs_bk_freight;
