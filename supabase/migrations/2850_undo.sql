-- Undo 2850. The table and its files are kept unless you drop them by hand (uncomment the last line).
drop policy if exists "purchase bills insert" on storage.objects;
drop policy if exists "purchase bills read only money roles" on storage.objects;
drop function if exists public.purchase_doc_link(uuid, text);
drop function if exists public.purchase_doc_zoho_bills(uuid, text);
drop function if exists public.purchase_doc_remove(uuid);
drop function if exists public.purchase_doc_add(uuid, uuid, uuid, text, text, text, text);
drop function if exists public.purchase_docs_list(uuid, uuid);
drop function if exists public._purchase_doc_may_open();
drop function if exists public._purchase_doc_may_add();
-- drop table public.sales_purchase_docs;
