-- A second run stops here and changes nothing; 3674_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3674 and signature = '(done)') then raise exception '3674 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3674 The freight certificate at Kinetic (D12, F59). Never 0 and never a buy: only the sell an Admin entered, or our own freight invoice.
-- Freight imports: from the sell rate, as at RKS. Switch: freight_certificate. NVOCC imports: built, but its switch nv_freight_certificate stays off until the owner says that Kinetic gives
-- certificates on its own House BL. There the amount is the freight invoice's; without one, the typed ocean freight. When both are there and differ it is refused, because the certificate has to
-- agree with our BL and our invoice; with neither, the freight is not known (on a Prepaid import the agent raised it).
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

select pg_temp.swap(3674, 'public.ff_cert_freight(uuid)', 'public.is_rks_tenant(s.tenant_id)', $b$public.feature_on(s.tenant_id, 'freight_certificate')$b$);

create or replace function public.kl_cert_freight(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_inv numeric; v_icur text; v_n int; v_nos text; v_sell numeric; v_scur text;
begin
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() and module = 'nvocc';
  if not found or not public._kl_feature(b.tenant_id, 'nv_freight_certificate') or not public.can_write_documents() then raise exception 'You cannot make a freight certificate here.' using errcode = 'insufficient_privilege'; end if;
  if b.direction is distinct from 'Import' then return jsonb_build_object('problem', 'A freight certificate is for imports.'); end if;
  select count(distinct x.cur), min(x.cur), sum(x.net), string_agg(distinct x.no, ', ') into v_n, v_icur, v_inv, v_nos from (
    select l.currency cur, l.qty * l.rate * (1 - coalesce(l.discount / nullif(l.amount, 0), 0)) net, coalesce(i.erp_ref, i.invoice_no) no from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
     where i.booking_id = b.id and i.ff_shipment_id is null and public._invoice_live_sale(i) and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and l.particulars ~* 'freight' and l.particulars !~* 'certificate') x;
  if v_n > 1 then return jsonb_build_object('problem', 'The freight on ' || v_nos || ' is in more than one currency. A certificate carries one.'); end if;
  select o.amount, o.currency into v_sell, v_scur from public.kl_booking_ocean_freight(b.id) o;
  v_inv := nullif(round(coalesce(v_inv, 0), 2), 0); v_sell := nullif(round(coalesce(v_sell, 0), 2), 0);
  if v_inv is not null and v_sell is not null and (v_icur <> v_scur or abs(v_inv - v_sell) > 0.01) then
    return jsonb_build_object('problem', format('The freight invoice %s says %s %s, but the booking says %s %s. Make them agree first: the certificate must match our BL and our invoice.', v_nos, v_icur, to_char(v_inv, 'FM999,999,990.00'), v_scur, to_char(v_sell, 'FM999,999,990.00')));
  end if;
  if v_inv is null and v_sell is null then
    return jsonb_build_object('problem', 'Freight not known. ' || case when public._freight_terms(b.freight_terms) = 'Prepaid' then 'It is Prepaid, so the agent raised it: ask the agent for the amount and enter it on the booking.' else 'Make the freight invoice, or enter the ocean freight on the booking.' end);
  end if;
  return jsonb_build_object('amount', coalesce(v_inv, v_sell), 'currency', coalesce(case when v_inv is not null then v_icur end, v_scur), 'from', case when v_inv is not null then 'freight invoice ' || v_nos else 'the ocean freight on the booking' end, 'terms', public._freight_terms(b.freight_terms));
end $$;
revoke all on function public.kl_cert_freight(uuid) from public, anon; grant execute on function public.kl_cert_freight(uuid) to authenticated;
alter table public.document_versions drop constraint if exists document_versions_doc_type_check;
alter table public.document_versions add constraint document_versions_doc_type_check check (doc_type = any (array['bl', 'backside', 'container_sheet', 'cro', 'onboard', 'can', 'do', 'offloading', 'freight_cert']));

insert into public._functions_before (migration, signature, body) values (3674, '(done)', 'select 1');
notify pgrst, 'reload schema';
