-- Undo 3660: the functions as they were. An invoice kept as slot, terminal, haulage, depot or repair becomes 'other' again; its type is noted in the file's read details first, so nothing is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3660 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3660;
drop trigger if exists purchase_doc_no_once on public.sales_purchase_docs;
drop function if exists public.tg_purchase_doc_no_once(), public._purchase_refuse_same_file(uuid, uuid, uuid, text, text, text, uuid), public._purchase_nv_kind(uuid, text);
update public.sales_purchase_docs set inv_read = coalesce(inv_read, '{}'::jsonb) || jsonb_build_object('cost_type', kind), kind = 'other' where kind in ('slot', 'terminal', 'haulage', 'depot', 'repair');
alter table public.sales_purchase_docs drop constraint sales_purchase_docs_kind_check;
alter table public.sales_purchase_docs add constraint sales_purchase_docs_kind_check check (kind in ('freight', 'local', 'other'));
drop function if exists public._nv_cost_word(text), public._nv_cost_type(text);
notify pgrst, 'reload schema';
