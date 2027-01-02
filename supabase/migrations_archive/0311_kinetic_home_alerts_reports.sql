-- 0311  KP6: Home FX card, Alerts, free-day warnings, overdue reminders, daily digest, phone push, Actual profit and Monthly pack run for Kinetic like RKS
--       (company switch = ff_rules_tenant, the same one the booking rules use).
-- The email alerts, overdue emails and phone push stay governed by their existing settings (alert_emails, overdue_emails are off; phone push is test-users only),
-- so nothing is sent to anyone by this migration. The daily digest subject now carries the company's own name instead of "RKS".
-- Not touched: zoho_begin_bill (waits for Kinetic's own Zoho connection), NVOCC alerts (enqueue_ops_alerts), vendor-bill server rules.
do $$
declare r record; d text; d2 text;
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('rks_alerts','free_day_warnings','digest_email_run','overdue_reminder_run','push_scan','push_subscribe','home_fx_rate','profit_actual','monthly_pack') loop
    d := pg_get_functiondef(r.oid);
    d2 := replace(d, 'public.is_rks_tenant(', 'public.ff_rules_tenant(');
    if r.proname = 'digest_email_run' then
      d2 := replace(d2, '''RKS daily digest '' ||', '(select tn.name from public.tenants tn where tn.id = t.id) || '' daily digest '' ||');
      if d2 not like '%daily digest%tn.id%' and d2 not like '%tn.name%' then raise exception 'digest subject not changed'; end if;
    end if;
    if d2 = d then raise exception 'unexpected function %', r.proname; end if;
    execute d2;
  end loop;
end $$;
