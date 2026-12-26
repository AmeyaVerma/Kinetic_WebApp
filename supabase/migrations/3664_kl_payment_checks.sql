-- A second run stops here and changes nothing; 3664_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3664 and signature = '(done)') then raise exception '3664 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3664 Payment checks at Kinetic as at RKS (D3: F8, F9, F135). Switch: payment_checks. RKS answers do not change; Fedrex has none of these checks, as before.
-- 1. A payment dated more than 60 days before its proforma: only an Admin, with a reason (needs no bank feed).
-- 2. Money from another company than the invoice is for: a reason. On an NVOCC booking the booking's customer, shipper, consignee, CHA and outside agent are no strangers,
--    so nothing is asked for them. At the ports where Kinetic is the agent itself there is no outside agent, so none is looked for.
-- 3. A transfer cannot be used for more than came in; one transfer may still pay many invoices.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

create or replace function public._payer_known(p_invoice uuid, p_payee text, p_description text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(bool_or(public._payer_is(p_payee, p_description, x.name)), false) from public.invoices i join public.bookings b on b.id = i.booking_id and i.ff_shipment_id is null
    cross join lateral (values (b.booking_party_name), (split_part(btrim(coalesce(b.shipper, '')), E'\n', 1)), (split_part(btrim(coalesce(b.consignee, '')), E'\n', 1)),
      ((select p.legal_name from public.parties p where p.id::text = b.cha_id::text)), ((select p.display_name from public.parties p where p.id::text = b.cha_id::text)),
      (case when not public._kl_we_are_agent_on(b.tenant_id, b.pol, coalesce(b.booking_date, current_date)) then (select a.name from public.agents a where a.id::text = b.origin_agent_id::text) end),
      (case when not public._kl_we_are_agent_on(b.tenant_id, b.pod, coalesce(b.booking_date, current_date)) then (select a.name from public.agents a where a.id::text = b.destination_agent_id::text) end),
      (case when not public._kl_we_are_agent_on(b.tenant_id, b.pod, coalesce(b.booking_date, current_date)) then (select a.name from public.agents a where a.id::text = b.pod_agent_id::text) end)) x(name)
   where i.id = p_invoice and public._kl_feature(i.tenant_id, 'payment_checks') $$;
revoke all on function public._payer_known(uuid, text, text) from public, anon, authenticated;
select pg_temp.swaps(3664, 'public.check_receipt()',
  $a$  if public._rks_tenant(new.tenant_id) then
    if i.doc_kind = 'Proforma'$a$, $b$  if public.feature_on(new.tenant_id, 'payment_checks') then -- 3664: Kinetic too
    if i.doc_kind = 'Proforma'$b$,
  $a$if not public._payer_is(t.payee, t.description, i.party_name) then$a$, $b$if not public._payer_is(t.payee, t.description, i.party_name) and not public._payer_known(i.id, t.payee, t.description) then$b$);

insert into public._functions_before (migration, signature, body) values (3664, '(done)', 'select 1');
notify pgrst, 'reload schema';
