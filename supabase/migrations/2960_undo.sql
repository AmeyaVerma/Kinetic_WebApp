-- Undo of 2960. Run the earlier files again afterwards for save_invoice, tick_ff_step, ff_invoice_step_sync, add_ff_doc_file, add_ff_step_file, delete_ff_doc_file
-- (their 2960 changes call functions dropped here) and 2920 for tg_line_freight_once.
drop policy if exists "lifecycle invoice files insert" on storage.objects;
drop trigger if exists zz_invoice_step_ticked on public.ff_lifecycle_ticks;
drop trigger if exists zz_invoice_rows_sync on public.invoices;
drop trigger if exists ab_invoice_one_freight on public.invoices;
drop function if exists public.ff_invoice_steps_list(uuid), public.ff_invoice_step_add(jsonb), public.ff_invoice_step_remove(uuid), public.ff_invoice_step_mark(uuid, date), public._ff_invoice_may(uuid),
  public.tg_invoice_step_ticked(), public._ff_invoice_sendable(uuid, text), public._cust_step_kind(text), public.tg_invoice_rows_sync(), public._ff_invoice_rows_sync(uuid), public._ff_next_local(uuid), public.tg_invoice_one_freight();
drop function if exists public._ff_invoice_row_ready(public.ff_invoice_steps);
drop table if exists public.ff_invoice_steps;
drop function if exists public._invoice_live_sale(public.invoices), public._invoice_bill_type(uuid);
alter table public.invoices drop column if exists bill_type;
