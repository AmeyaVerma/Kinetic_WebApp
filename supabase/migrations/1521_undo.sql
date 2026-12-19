-- 1521 undo: takes the TDS letter checks out of publish_invoice and the two portal lists, and 'tds_form16a' out of set_notification_pref.
begin;
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.publish_invoice(uuid)'::regprocedure);
  n := regexp_replace(d, E'\\n  -- 1521: the customer cut TDS.*?\\n  end if;', '', 's');
  if n <> d then execute n; end if;
  d := pg_get_functiondef('public.rks_portal_invoices()'::regprocedure);
  n := regexp_replace(d, E'     -- 1521: a Tax Invoice waiting.*?booking_id\\)\\)\\n', '', 's');
  if n <> d then execute n; end if;
  d := pg_get_functiondef('public.kl_customer_invoices(uuid)'::regprocedure);
  n := regexp_replace(d, E'\\n     -- 1521: a Tax Invoice waiting.*?booking_id\\)\\)', '', 's');
  if n <> d then execute n; end if;
  d := pg_get_functiondef('public.set_notification_pref(text, boolean, boolean)'::regprocedure);
  n := replace(d, $a$'quote_expiring', 'tds_form16a') then$a$, $b$'quote_expiring') then$b$);
  if n <> d then execute n; end if;
end $$;
delete from public.notification_prefs where type = 'tds_form16a';
commit;
