drop function if exists public.purchase_doc_set_kind(uuid, text);
drop function if exists public._purchase_doc_to_step(uuid, text);
do $x$ begin
  execute replace(pg_get_functiondef('public.tg_line_invoice_purchase()'::regprocedure), $b$    if new.deleted_at is null and nullif(current_setting('app.purchase_doc_adopt', true), '') is not null then -- 3312: a file already in the list gets its step
      update public.sales_purchase_docs set source_file_id = new.id, kind = case new.slot when 'LINE_FREIGHT_INV' then 'freight' else 'local' end where id = current_setting('app.purchase_doc_adopt', true)::uuid;
    elsif new.deleted_at is null then$b$, '    if new.deleted_at is null then');
end $x$;
