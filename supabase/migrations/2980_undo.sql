-- Undo of 2980
drop policy if exists "dit certificates insert" on storage.objects;
drop function if exists public.invoice_dit_add(uuid, text, text), public.invoice_dit_remove(uuid), public._invoice_dit_may_add();
drop table if exists public.invoice_dit_files;
