-- A second run stops here and changes nothing; 3624_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3624 and signature = '(done)') then raise exception '3624 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3624 (A3: Y3, S32): the Kinetic portal keeps its promise. Behind the switch portal_money_roles; RKS answers as before (its rule is in 3332), Fedrex has no switch.
-- 1. Only Admin and Accounts logins of a customer or an agent see money: invoices, invoice files, statements, statement lines, the rate per late day.
-- 2. Papers: a fixed list of what may show in place of a search for words. Draft BL, our House BL once every House BL of the booking is released, arrival notice,
--    our DO while one is issued. Everything else on the booking stays inside: the line's MBL, slot invoices, the line's DO, and any file with an odd type name.
--    Our own invoices have their own way out (portal_invoice_file).
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
create or replace function public._kl_portal_money() returns boolean language sql stable security definer set search_path to 'public' as $function$
  select case when public._kl_feature(public.auth_tenant_id(), 'portal_money_roles') then public.portal_role_can('accounts') else true end
$function$;
create or replace function public._kl_portal_doc_ok(p_booking uuid, p_type text) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select case
      when not public._kl_feature(b.tenant_id, 'portal_money_roles') then true
      when t.k in ('bl draft', 'draft bl', 'hbl draft', 'draft hbl', 'house bl draft', 'draft house bl') then true
      when t.k in ('can', 'an', 'arrival notice', 'cargo arrival notice') then true
      when t.k in ('bl', 'hbl', 'house bl') then
        exists (select 1 from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status = 'Released')
        and not exists (select 1 from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status not in ('Released', 'Cancelled'))
      when t.k in ('do', 'delivery order') then exists (select 1 from public.kl_delivery_orders d where d.booking_id = b.id and d.voided_at is null)
      else false end
    from public.bookings b cross join lateral (select btrim(regexp_replace(lower(coalesce(p_type, '')), '[\s_-]+', ' ', 'g')) k) t where b.id = p_booking), false)
$function$;
revoke all on function public._kl_portal_money(), public._kl_portal_doc_ok(uuid, text) from public, anon, authenticated;
comment on function public._kl_portal_money() is 'May this portal login see money? 3624: Admin and Accounts only, at a company with the switch portal_money_roles.';
comment on function public._kl_portal_doc_ok(uuid, text) is 'May this paper of a booking show on the portal? 3624: a fixed list, at a company with the switch portal_money_roles.';

select pg_temp.swap(3624, 'public.kl_customer_invoices(uuid)', $a$  perform public.kl_portal_check('customer');
$a$, $b$  perform public.kl_portal_check('customer');
  if not public._kl_portal_money() then return; end if; -- 3624
$b$);
select pg_temp.swap(3624, 'public.kl_agent_statements()', $a$  perform public.kl_portal_check('agent');
$a$, $b$  perform public.kl_portal_check('agent');
  if not public._kl_portal_money() then return; end if; -- 3624
$b$);
select pg_temp.swap(3624, 'public.kl_agent_statement_lines(uuid)', $a$  perform public.kl_portal_check('agent');
$a$, $b$  perform public.kl_portal_check('agent');
  if not public._kl_portal_money() then perform public.portal_role_require('accounts'); end if; -- 3624
$b$);
select pg_temp.swap(3624, 'public.kl_agent_confirm_statement(uuid)', $a$  perform public.kl_portal_check('agent');
$a$, $b$  perform public.kl_portal_check('agent');
  if not public._kl_portal_money() then perform public.portal_role_require('accounts'); end if; -- 3624
$b$);
select pg_temp.swap(3624, 'public.kl_customer_box_clock(uuid)', $a$public.dnd_tariff_slabs s where z.ok and$a$, $b$public.dnd_tariff_slabs s where z.ok and public._kl_portal_money() and$b$);
select pg_temp.swap(3624, 'public.account_statement(uuid)', $a$    if p_party is distinct from public.portal_party_id() then return; end if;$a$, $b$    if p_party is distinct from public.portal_party_id() or not public._kl_portal_money() then return; end if;$b$);
select pg_temp.swap(3624, 'public.portal_my_documents()', $a$     and not public._portal_doc_hidden(d.doc_type)$a$, $b$     and not public._portal_doc_hidden(d.doc_type) and public._kl_portal_doc_ok(d.booking_id, d.doc_type)$b$);
select pg_temp.swap(3624, 'public.portal_booking_document_file(uuid)', $a$     and not public._portal_doc_hidden(d.doc_type)$a$, $b$     and not public._portal_doc_hidden(d.doc_type) and public._kl_portal_doc_ok(d.booking_id, d.doc_type)$b$);
-- no notice about a paper that does not show
select pg_temp.swap(3624, 'public.tg_portal_booking_document()', $a$  if not found or coalesce(b.is_test, false) then return new; end if;$a$, $b$  if not found or coalesce(b.is_test, false) or not public._kl_portal_doc_ok(new.booking_id, new.doc_type) then return new; end if;$b$);

insert into public._functions_before (migration, signature, body) values (3624, '(done)', 'select 1');
notify pgrst, 'reload schema';
