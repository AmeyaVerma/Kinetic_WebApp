-- 0892 (Siddharth 107): a customer's credit days set the invoice's due date. File only: NOT applied.
-- No begin/commit inside, so the rolled-back proof can wrap it.
-- Before this, save_invoice set due_date = invoice_date unless the browser sent one, so every RKS invoice was due the day it
-- was raised (PF2627-0002/-0003 for ABHAYRAJ). The screen now sends invoice date + credit days; this trigger does the same on the
-- server, so an older screen or another path cannot save a same-day due date for a customer who has credit days.
-- Credit days, in order: parties.credit_limit_days, then the customer's payment term (customer_accounts.payment_terms) found by
-- name in master_payment_terms, then "Net N" in the term's own text. Nothing recorded: the due date is left as sent.
-- Only RKS sales documents (type AR, Proforma or Tax Invoice) that are not yet locked. A due date later than the invoice
-- date that someone chose stays as it is.

create or replace function public.party_credit_days(p_party uuid) returns integer
language plpgsql stable security definer set search_path to 'public' as $$
declare v int; t text;
begin
  if p_party is null then return null; end if;
  select credit_limit_days into v from public.parties where id = p_party;
  if v is not null and v >= 0 then return v; end if;
  select payment_terms into t from public.customer_accounts where party_id = p_party limit 1;
  if coalesce(trim(t), '') = '' then return null; end if;
  select m.days into v from public.master_payment_terms m join public.parties p on p.id = p_party and p.tenant_id = m.tenant_id
   where m.name = t and m.active order by m.created_at limit 1;
  if v is not null then return v; end if;
  if t ~* '(advance|immediate|on receipt|cash)' then return 0; end if;
  return nullif(substring(t from '(?i)(\d{1,3})'), '')::int;
end $$;
-- internal: only the trigger below uses it (credit days are hidden from staff)
revoke all on function public.party_credit_days(uuid) from public, anon, authenticated;

create or replace function public.invoice_due_from_credit_days() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare d int;
begin
  if new.type is distinct from 'AR' or new.doc_kind not in ('Proforma', 'Tax Invoice') or new.party_id is null or new.invoice_date is null then return new; end if;
  if tg_op = 'UPDATE' and old.locked_at is not null then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if new.due_date is not null and new.due_date > new.invoice_date then return new; end if;
  d := public.party_credit_days(new.party_id);
  if d is not null then new.due_date := new.invoice_date + d; end if;
  return new;
end $$;
revoke all on function public.invoice_due_from_credit_days() from public, anon, authenticated;
drop trigger if exists ab_invoice_due_from_credit_days on public.invoices;
create trigger ab_invoice_due_from_credit_days before insert or update of invoice_date, due_date, party_id, locked_at on public.invoices
  for each row execute function public.invoice_due_from_credit_days();
