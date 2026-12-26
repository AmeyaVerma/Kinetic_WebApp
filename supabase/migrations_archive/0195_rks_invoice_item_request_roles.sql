-- 0195 D4: only people who raise invoices (Finance, Operations, Documentation) may ask for a new invoice item, and only an Admin
-- changes or removes one. Without this, 0194 let any signed-in role file the request (it goes to Approvals; nothing is created until approved).
create or replace function public.guard_invoice_item_request() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or public.is_admin() or current_setting('app.master_change_apply', true) = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'INSERT' and public.auth_role() in ('finance', 'ops', 'documentation') then return new; end if;
  raise exception 'Only an Admin can change the Invoice Items master. Finance, Operations and Documentation can ask for a new item.' using errcode = 'insufficient_privilege';
end $$;
drop trigger if exists aa_guard_invoice_item_request on public.invoice_items;
create trigger aa_guard_invoice_item_request before insert or update or delete on public.invoice_items for each row execute function public.guard_invoice_item_request();
