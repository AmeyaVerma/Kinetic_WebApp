-- 3240 (Sudarshan sir through Siddharth, 25 Dec 2026): Invoice type gets a third choice, "Additional local invoice". It behaves as a local invoice everywhere
-- (many per booking, its own Lifecycle step, the DO rules); only its name differs.
alter table public.invoices drop constraint invoices_bill_type_check, add constraint invoices_bill_type_check check (bill_type = any (array['freight', 'local', 'additional_local'])) not valid;
alter table public.invoices validate constraint invoices_bill_type_check;
create or replace function public._invoice_bill_type(p_invoice uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(case when i.bill_type = 'additional_local' then 'local' else i.bill_type end, case when exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* 'freight' and l.particulars !~* 'certificate') then 'freight' else 'local' end) from public.invoices i where i.id = p_invoice $$;
do $x$ declare e text[]; d text; fn regprocedure; begin
  foreach e slice 1 in array array[
    array['save_invoice', $a$in ('freight', 'local') then$a$, $b$in ('freight', 'local', 'additional_local') then$b$],
    array['ff_invoice_steps_list', $a$'title', e.title,$a$, $b$'title', coalesce(e.title, (select 'Additional local invoice' from public.invoices i where i.id = e.invoice_id and i.bill_type = 'additional_local')),$b$],
    array['kl_invoice_steps_list', $a$'title', e.title,$a$, $b$'title', coalesce(e.title, (select 'Additional local invoice' from public.invoices i where i.id = e.invoice_id and i.bill_type = 'additional_local')),$b$]
  ] loop
    select oid::regprocedure into strict fn from pg_proc where pronamespace = 'public'::regnamespace and proname = e[1];
    d := pg_get_functiondef(fn);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3240: % is not as expected', e[1]; end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
