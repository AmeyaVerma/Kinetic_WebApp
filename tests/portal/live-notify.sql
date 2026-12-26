-- The live bodies (26 Dec 2026) of two more functions that 3802 changes, with a stand-in for the mail queue.
create table public.told (event text, usr uuid, subject text);
create function public.enqueue_notification(t uuid, e text, usr uuid, s text, b text, k text, id text) returns void language sql as $$ insert into public.told values (e, usr, s) $$;
create table if not exists public.bookings (id uuid, booking_ref text);
alter table public.invoices add if not exists status text, add if not exists booking_id uuid, add if not exists zoho_invoice_id text, add if not exists total_inr numeric, add if not exists paid_amount numeric, add if not exists receipt_path text, add if not exists due_date date, add if not exists invoice_date date;
create function public.acc_gate_any(k text[], l boolean) returns boolean language sql stable as $$ select l $$;
create function public.can_read_accounts() returns boolean language sql stable as $$ select public.auth_role() in ('admin', 'finance') $$;
create function public._rks_pay_rules(t uuid) returns boolean language sql stable as $$ select public.is_rks_tenant(t) $$;
create function public._kl_portal_money() returns boolean language sql stable as $$ select true $$; -- kl-shared-base.sql has the real one
CREATE OR REPLACE FUNCTION public.account_statement(p_party uuid)
 RETURNS TABLE(invoice_id uuid, invoice_no text, doc_kind text, invoice_date date, due_date date, currency text, total_inr numeric, status text, paid_at timestamp with time zone, paid_amount numeric, has_receipt boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.portal_kind() = 'customer' then
    if p_party is distinct from public.portal_party_id() or not public._kl_portal_money() or (public.is_rks_tenant(public.auth_tenant_id()) and not public.portal_role_can('accounts')) then return; end if;
  elsif not public.acc_gate_any(array['acc.invoices.view','cust.statement.view'], public.can_read_accounts()) then
    return;
  end if;
  return query
    select i.id, i.invoice_no, i.doc_kind, i.invoice_date, i.due_date, i.currency, i.total_inr, i.status, i.paid_at, i.paid_amount,
           (i.receipt_path is not null)
      from public.invoices i
     where i.tenant_id = public.auth_tenant_id() and i.party_id = p_party and (i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))
       and (public.portal_kind() is null or (i.published_to_portal and coalesce(i.status, '') <> 'Cancelled'))
     order by i.invoice_date desc nulls last, i.invoice_no;
end $function$;
CREATE OR REPLACE FUNCTION public.notify_invoice_events()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid;
  v_event text;
  v_subject text;
  v_body text;
begin
  if new.party_id is null then
    return new;
  end if;
  if new.published_to_portal and not coalesce(old.published_to_portal, false) then
    v_event := 'invoice.published';
    v_subject := 'Invoice ' || coalesce(new.zoho_invoice_id, new.invoice_no) || ' is available';
    v_body := 'An invoice for ' || coalesce((select booking_ref from public.bookings where id = new.booking_id), 'your shipment')
              || ' has been added to your portal.';
  elsif new.paid_at is not null and old.paid_at is null and new.published_to_portal then
    v_event := 'invoice.paid';
    v_subject := 'Payment received for invoice ' || coalesce(new.zoho_invoice_id, new.invoice_no);
    v_body := 'We have confirmed your payment for invoice ' || coalesce(new.zoho_invoice_id, new.invoice_no) || '. Thank you.';
  else
    return new;
  end if;
  for v_user in
    select pa.user_id from public.portal_accounts pa
     where pa.party_id = new.party_id and pa.tenant_id = new.tenant_id
  loop
    perform public.enqueue_notification(new.tenant_id, v_event, v_user, v_subject, v_body, 'invoice', new.id::text);
  end loop;
  return new;
end
$function$;
create trigger invoices_notify after update on public.invoices for each row execute function public.notify_invoice_events();
