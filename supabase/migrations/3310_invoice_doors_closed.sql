-- 3310 (audit F21, F22, F124, F136). The figures, dates and numbers of an invoice change only through the ERP's own functions.
-- F21: no signed-in person writes invoices or invoice_lines straight into the table. No screen does; every one goes through Save. Closed for every company.
-- F22: a signed-in person can no longer draw invoice numbers. Only the Kinetic BL series (Document Maker) is given to the browser.
-- F124: one live sales document per number and company, also on Restore.
-- F136: place of supply, state, due date, LUT, notes, remarks and terms of a created invoice are locked like its amounts.

-- F21. Runs as the caller: inside the ERP's functions that is the owner, on a direct write it is the signed-in role.
create or replace function public.guard_invoice_direct_write() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if current_user in ('authenticated', 'anon') then
    raise exception 'Invoices are changed only from the Invoicing screens.' using errcode = 'insufficient_privilege';
  end if;
  return null;
end $$;
revoke all on function public.guard_invoice_direct_write() from public, anon, authenticated;
drop trigger if exists a0_no_direct_write on public.invoices;
create trigger a0_no_direct_write before insert or update or delete on public.invoices for each statement execute function public.guard_invoice_direct_write();
drop trigger if exists a0_no_direct_write on public.invoice_lines;
create trigger a0_no_direct_write before insert or update or delete on public.invoice_lines for each statement execute function public.guard_invoice_direct_write();

-- F22
create or replace function public._document_number_for_screen(p_series text, p_fy text) returns integer language plpgsql security definer set search_path to 'public' as $$
declare v integer;
begin
  if public.auth_tenant_id() is null or not public.is_staff() then raise exception 'no tenant in session' using errcode = 'insufficient_privilege'; end if;
  if p_series is distinct from 'nvocc_bl' then raise exception 'This number is given when the document is saved.' using errcode = 'insufficient_privilege'; end if;
  insert into public.document_sequences (tenant_id, series, fy_code, last_value) values (public.auth_tenant_id(), p_series, coalesce(p_fy, public.fy_code()), 1)
  on conflict (tenant_id, series, fy_code) do update set last_value = public.document_sequences.last_value + 1 returning last_value into v;
  return v;
end $$;
revoke all on function public._document_number_for_screen(text, text) from public, anon;
grant execute on function public._document_number_for_screen(text, text) to authenticated;

create or replace function public.next_document_number(p_series text, p_fy_code text default null::text) returns integer language plpgsql security invoker set search_path to 'public' as $$
declare
  v_fy text := case when p_series = 'erp_invoice' then 'ALL' else coalesce(p_fy_code, public.fy_code()) end;
  v_next int;
begin
  -- 3310: called straight from a screen; the ERP's own functions run as the owner and pass
  if current_user in ('authenticated', 'anon') then return public._document_number_for_screen(p_series, p_fy_code); end if;
  if public.auth_tenant_id() is null then raise exception 'no tenant in session'; end if;
  insert into public.document_sequences (tenant_id, series, fy_code, last_value)
  values (public.auth_tenant_id(), p_series, v_fy, 1)
  on conflict (tenant_id, series, fy_code) do update set last_value = public.document_sequences.last_value + 1
  returning last_value into v_next;
  return v_next;
end $$;
revoke all on function public.allocate_invoice_number(text) from public, anon, authenticated;

-- F124
create or replace function public.guard_invoice_number_once() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_other text;
begin
  if new.type is distinct from 'AR' or new.deleted_at is not null or nullif(btrim(new.invoice_no), '') is null then return new; end if;
  select coalesce(i.party_name, 'another customer') into v_other from public.invoices i
   where i.tenant_id = new.tenant_id and i.type = 'AR' and i.deleted_at is null and i.id <> new.id and upper(btrim(i.invoice_no)) = upper(btrim(new.invoice_no)) limit 1;
  if found then
    raise exception 'The number % is already on another invoice (%).%', new.invoice_no, v_other,
      case when tg_op = 'UPDATE' and old.deleted_at is not null then ' This one cannot be restored.' else '' end using errcode = 'unique_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_invoice_number_once() from public, anon, authenticated;
drop trigger if exists ab_invoice_number_once on public.invoices;
create trigger ab_invoice_number_once before insert or update of invoice_no, deleted_at, type, tenant_id on public.invoices for each row execute function public.guard_invoice_number_once();
create unique index if not exists invoices_live_number_once on public.invoices (tenant_id, upper(btrim(invoice_no)))
  where type = 'AR' and deleted_at is null and nullif(btrim(invoice_no), '') is not null;

-- F136
do $x$
declare d text; s text;
begin
  d := pg_get_functiondef('public.guard_erp_invoice()'::regprocedure);
  foreach s in array array['new', 'old'] loop
    if length(d) - length(replace(d, s || '.tax_invoice_by, ' || s || '.amount_in_words)', '')) <> length(s || '.tax_invoice_by, ' || s || '.amount_in_words)') then
      raise exception '3310: guard_erp_invoice is not as expected';
    end if;
    d := replace(d, s || '.tax_invoice_by, ' || s || '.amount_in_words)',
      replace('@.tax_invoice_by, @.amount_in_words, @.place_of_supply, @.place_of_supply_code, @.party_state, @.due_date, @.lut_number, @.notes, @.remarks, @.terms)', '@', s));
  end loop;
  execute d;
end $x$;
