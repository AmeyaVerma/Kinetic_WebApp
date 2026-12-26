-- 3333 (RKS audit, 25 Dec 2026): the Permissions page shows only boxes that do something. Items F189, F42, F12, F35.
-- 42 boxes changed nothing: no screen and no database rule reads them. They are marked retired: the page no longer offers them and nobody can tick them.
-- Nothing is deleted; what people had ticked stays on record. The Comments boxes were in the same group and now do what they say (3332).
-- F42 / F12: the shared security list. Another company's Admin can neither read nor change the RKS minimum margin, and the sign-in code switch is changed
--      only through its own function. F35: a flag lets a data correction suspend logins without sending every Admin a notice for each one.

alter table public.access_catalogue add column if not exists retired boolean not null default false;
comment on column public.access_catalogue.retired is '3333: no screen or rule reads this key any more; the Permissions page leaves it out';

update public.access_catalogue set requires = null where key in ('mail.arrival.use', 'mail.digest.use', 'mail.inbox.view') and requires = 'home.page.view';
update public.access_catalogue set requires = null where key = 'cust.portal.use' and requires = 'cust.portal.view';
update public.access_catalogue set requires = null where key = 'settings.restricted_lanes.use' and requires = 'settings.restricted_lanes.view';
update public.access_catalogue set retired = true where key in (
  'home.page.view', 'home.export.use', 'home.card.fx.view', 'tracker.mark_milestone.use', 'tracker.export.use', 'detention.export.use',
  'rb.shipment.key_change_request.use', 'rb.shipment.cha.use', 'rb.invoicing.amounts.view', 'rb.invoicing.amounts.use', 'rb.documents.download.use',
  'rb.documents.generate_pdf.use', 'rb.documents.generate_word.use', 'rb.on_soa_chip.use', 'acc.invoice.pdf.use', 'acc.receipts.mark_paid_request.use',
  'acc.payables.decide.use', 'acc.invoice_amounts.use', 'cust.statement.export.use', 'cust.credit_limit.view', 'cust.credit_limit.use', 'cust.sanctions.view',
  'cust.sanctions.use', 'cust.portal.view', 'cust.audit.view', 'cust.notifications.view', 'cust.notifications.use', 'agents.reports.export.use',
  'rep.shipments.export.use', 'rep.profit_agent.view', 'appr.export.use', 'master.containers.export.use', 'master.invoice_items.export.use', 'master.hub.view',
  'master.parties.history.use', 'master.cfs.mail.use', 'settings.page.view', 'settings.restricted_lanes.view', 'search.global.view', 'comments.record.view',
  'comments.record.use', 'notifications.bell.view');

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.person_grants(uuid)', $a$     where c.company = 'both' or (c.company = 'rks' and v_tk) or (c.company = 'kinetic' and not v_rks)$a$,
          $b$     where not c.retired and (c.company = 'both' or (c.company = 'rks' and v_tk) or (c.company = 'kinetic' and not v_rks))$b$],
    array['public.set_grant(uuid,text,boolean)', $a$  if p_on and public.rks_sensitive_key(p_key)$a$,
          $b$  if p_on and c.retired then raise exception 'That box is no longer used: nothing in the ERP reads it.' using errcode = 'restrict_violation'; end if; -- 3333
  if p_on and public.rks_sensitive_key(p_key)$b$],
    array['public.tg_notify_member()', $a$    if new.status = 'Suspended' and old.status$a$, $b$    if coalesce(current_setting('app.quiet_status', true), '') <> '1' and new.status = 'Suspended' and old.status$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3333: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

drop policy if exists rks_margin_own_companies on public.security_settings;
create policy rks_margin_own_companies on public.security_settings as restrictive for all to authenticated
  using (key <> 'rks_min_margin_pct' or (select public.ff_rules_tenant(public.auth_tenant_id())))
  with check ((key <> 'rks_min_margin_pct' or (select public.ff_rules_tenant(public.auth_tenant_id()))) and key not like 'require_otp%');
