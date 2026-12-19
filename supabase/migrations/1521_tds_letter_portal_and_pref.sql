-- 1521 (Siddharth, 19 Dec 2026, change 2 follow-up to 1520; RKS and Kinetic, tenant-scoped).
--   His words: "No tax invoice will viewed/made or downloaed till TDS letter is uploaded for the same."
--   1. publish_invoice refuses a Tax Invoice while its booking waits for the customer's TDS letter.
--   2. The customer portals (RKS rks_portal_invoices, Kinetic kl_customer_invoices) leave such a Tax Invoice out until the letter is in.
--   3. set_notification_pref takes 'tds_form16a', so Finance and Admin can switch the Form 16A reminder (1520) off or on.
-- No begin/commit inside, so the rolled-back proof can wrap it. Undo: 1521_undo.sql.

do $$
declare d text; n text;
  a text := $a$  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;$a$;
begin
  d := pg_get_functiondef('public.publish_invoice(uuid)'::regprocedure);
  if position('_tds_letter_pending' in d) > 0 then raise notice '1521: publish_invoice already checks the TDS letter'; return; end if;
  if position(a in d) = 0 then raise exception '1521: publish_invoice text not as expected; nothing changed'; end if;
  n := replace(d, a, a || $x$
  -- 1521: the customer cut TDS on this booking, so the Tax Invoice is not published until their TDS letter is in
  if public.invoice_tds_block(p_invoice) is not null then
    raise exception 'Waiting for TDS letter. The customer cut TDS on this booking: upload their TDS letter on the booking before publishing this Tax Invoice.' using errcode = 'restrict_violation';
  end if;$x$);
  execute n;
end $$;

do $$
declare d text; n text;
  a text := $a$     and i.cancelled_at is null and i.deleted_at is null
   order by i.invoice_date desc$a$;
begin
  d := pg_get_functiondef('public.rks_portal_invoices()'::regprocedure);
  if position('_tds_letter_pending' in d) > 0 then raise notice '1521: rks_portal_invoices already checks the TDS letter'; return; end if;
  if position(a in d) = 0 then raise exception '1521: rks_portal_invoices text not as expected; nothing changed'; end if;
  n := replace(d, a, $x$     and i.cancelled_at is null and i.deleted_at is null
     -- 1521: a Tax Invoice waiting for the customer's TDS letter stays off the portal
     and not (i.doc_kind = 'Tax Invoice' and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))
   order by i.invoice_date desc$x$);
  execute n;
end $$;

do $$
declare d text; n text;
  a text := $a$     and (p_booking is null or b.id = p_booking)$a$;
begin
  d := pg_get_functiondef('public.kl_customer_invoices(uuid)'::regprocedure);
  if position('_tds_letter_pending' in d) > 0 then raise notice '1521: kl_customer_invoices already checks the TDS letter'; return; end if;
  if position(a in d) = 0 then raise exception '1521: kl_customer_invoices text not as expected; nothing changed'; end if;
  n := replace(d, a, a || $x$
     -- 1521: a Tax Invoice waiting for the customer's TDS letter stays off the portal
     and not (i.doc_kind = 'Tax Invoice' and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))$x$);
  execute n;
end $$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.set_notification_pref(text, boolean, boolean)'::regprocedure);
  if position('tds_form16a' in d) > 0 then raise notice '1521: set_notification_pref already takes tds_form16a'; return; end if;
  n := replace(d, $a$'quote_expiring') then$a$, $b$'quote_expiring', 'tds_form16a') then$b$);
  if n = d then raise exception '1521: set_notification_pref text not as expected; nothing changed'; end if;
  execute n;
end $$;
