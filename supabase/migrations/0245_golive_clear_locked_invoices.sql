-- NOT APPLIED (7 Dec 2026): the apply was refused by the session safety check; Ameya applies it himself in the SQL Editor, then 0244.
-- 0245 (RKS go-live). Ameya, 7 Dec: "Apply and push to main" (remove all test data; Siddharth: "remove all").
-- 0244 stopped on 9 test invoices that were created and locked in the ERP: guard_erp_invoice and guard_erp_invoice_lines
-- refuse to delete them, with no switch. This adds one narrow exception to the DELETE of both guards: the go-live cleanup
-- switch (app.go_live_clear, the same switch guard_no_booking_delete already honours), and only when no one is signed in
-- (auth.uid() is null: a server-side SQL run, never a user of the app). Everything else in both guards is unchanged.
create or replace function public.guard_erp_invoice_lines()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id); locked boolean;
begin
  if tg_op = 'DELETE' and auth.uid() is null and coalesce(current_setting('app.go_live_clear', true), '') = '1' then return old; end if;
  select (made_in_erp and locked_at is not null) into locked from public.invoices where id = v_inv;
  if coalesce(locked, false) then raise exception 'This invoice is created and locked. Correct it with a credit note.' using errcode = 'restrict_violation'; end if;
  return coalesce(new, old);
end $function$;

create or replace function public.guard_erp_invoice()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare fn boolean := coalesce(current_setting('app.erp_invoice_fn', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    if new.made_in_erp and auth.uid() is not null and not fn and coalesce(current_setting('app.erp_save', true), '') <> '1' then
      raise exception 'Create invoices from the Invoicing tab.' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if auth.uid() is null and coalesce(current_setting('app.go_live_clear', true), '') = '1' then return old; end if;
    if old.made_in_erp and old.locked_at is not null then raise exception 'A created invoice cannot be deleted. Raise a credit note.' using errcode = 'restrict_violation'; end if;
    return old;
  end if;
  if not old.made_in_erp then return new; end if;

  if old.locked_at is not null and (
       (new.subtotal, new.tax_total, new.round_off, new.grand_total, new.total_inr, new.party_id, new.party_name, new.party_gstin, new.party_address,
        new.party_state_code, new.currency, new.fx_rate, new.invoice_date, new.tax_treatment, new.doc_kind, new.type, new.booking_id,
        new.ff_shipment_id, new.against_invoice_id, new.erp_ref, new.invoice_no, new.locked_at, new.tax_invoice_at, new.tax_invoice_by, new.amount_in_words)
       is distinct from
       (old.subtotal, old.tax_total, old.round_off, old.grand_total, old.total_inr, old.party_id, old.party_name, old.party_gstin, old.party_address,
        old.party_state_code, old.currency, old.fx_rate, old.invoice_date, old.tax_treatment, old.doc_kind, old.type, old.booking_id,
        old.ff_shipment_id, old.against_invoice_id, old.erp_ref, old.invoice_no, old.locked_at, old.tax_invoice_at, old.tax_invoice_by, old.amount_in_words)) then
    raise exception 'This invoice is created and locked. Correct it with a credit note.' using errcode = 'restrict_violation';
  end if;
  if (new.locked_at is distinct from old.locked_at or new.doc_kind is distinct from old.doc_kind or new.discount_approved_by is distinct from old.discount_approved_by)
     and not fn then
    raise exception 'Use Create Tax Invoice.' using errcode = 'restrict_violation';
  end if;
  if (new.zoho_invoice_id is distinct from old.zoho_invoice_id or new.zoho_invoice_number is distinct from old.zoho_invoice_number
      or new.zoho_status is distinct from old.zoho_status or new.zoho_pushed_at is distinct from old.zoho_pushed_at
      or new.zoho_exception_at is distinct from old.zoho_exception_at or new.zoho_exception_by is distinct from old.zoho_exception_by
      or new.zoho_exception_reason is distinct from old.zoho_exception_reason)
     and coalesce(current_setting('app.zoho_fn', true), '') <> '1' then
    raise exception 'The Zoho fields are set only by the Zoho link.' using errcode = 'restrict_violation';
  end if;
  if new.zoho_invoice_id is distinct from old.zoho_invoice_id then
    if old.zoho_invoice_id is not null then raise exception 'This invoice is already in Zoho. It is saved there once.' using errcode = 'restrict_violation'; end if;
    if not (new.doc_kind = 'Tax Invoice' and new.type = 'AR' and new.locked_at is not null) and new.zoho_exception_at is null then
      raise exception 'Create the Tax Invoice first. An Admin can allow a Zoho draft before it, with a reason.' using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end $function$;
