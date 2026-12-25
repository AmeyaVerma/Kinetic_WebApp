-- Undo 1530 (Docs missing before the tax invoice). Takes the 1530 block out of create_tax_invoice, then drops what 1530 added.
do $do$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) into v_def;
  if position('-- 1530:' in v_def) = 0 then return; end if;
  v_new := regexp_replace(v_def, '  -- 1530: change 10.*?\n  end if;\n(  -- 1520: the customer cut TDS on this job)', '\1', 's');
  if v_new = v_def or position('-- 1530:' in v_new) > 0 then raise exception '1530 undo: could not take the block out of create_tax_invoice'; end if;
  execute v_new;
end $do$;
drop function if exists public.invoice_docs_missing_many(uuid[]);
drop function if exists public.ff_docs_missing(uuid, uuid);
drop function if exists public._ff_docs_missing(uuid, uuid);
drop function if exists public.docs_required_set(text, text[]);
drop function if exists public.docs_required_get();
drop function if exists public._docs_required_items(uuid, text);
drop function if exists public._docs_required_default(text);
drop function if exists public.docs_required_choices();
drop table if exists public.docs_required;
