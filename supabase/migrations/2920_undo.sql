-- Undo of 2920. Run 2880 (and purchase_doc_remove, purchase_docs_for_invoice of 2850, 2860) again afterwards: their functions were replaced.
drop trigger if exists ac_line_freight_once on public.ff_doc_files;
drop trigger if exists zz_line_invoice_purchase on public.ff_doc_files;
drop function if exists public.tg_line_freight_once();
drop function if exists public.tg_line_invoice_purchase();
drop function if exists public.line_invoice_add(uuid, text, text, text, bigint, text, text, text, uuid);
drop function if exists public.purchase_pick_list(uuid, uuid, uuid);
drop function if exists public.purchase_pick_set(uuid, uuid, boolean);
drop function if exists public.sales_yet_to_make();
-- sales_purchase_links and the kind / source_file_id columns are kept: they hold which purchase belongs to which sales invoice.
