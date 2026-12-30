-- 3734: a cross trade gets no local invoice and nothing asks for one. On a LOCAL copy with every migration; rolled back.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/cross-trade-db.sql
\set QUIET 1
begin;
create function pg_temp.eq(what text, got text, want text) returns void language plpgsql as $$ begin if got is distinct from want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.be(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true); update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.asks(b uuid) returns text language sql security definer as $$ select string_agg(key, ',' order by ord) from public._kl_release_rows(b) where not ok and part = 'money' $$;
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; b uuid[]; i int; r text; iv uuid := gen_random_uuid(); p text[]; ag uuid;
begin
  select id into ag from agents where tenant_id = k and status = 'Active' order by id limit 1;
  for i in 1..5 loop b[i] := gen_random_uuid(); end loop;
  set local session_replication_role = replica;
  -- 1 cross trade Prepaid, 2 cross trade Collect, 3 cross trade Prepaid with a local invoice made anyway, 4 export Prepaid, 5 import Collect. All past their date
  insert into bookings (id, tenant_id, booking_ref, module, direction, cross_trade, pol, pod, booking_date, etd, eta, shipped_on_board, arrival_date, freight_terms, container_type, container_qty, origin_agent_id, pod_agent_id, workflow_status)
    select b[n], k, 'TCROSS-' || n, 'nvocc', case when n = 5 then 'Import' else 'Export' end, n < 4, case when n = 4 then 'NHAVA SHEVA' else 'SOHAR' end, case when n = 5 then 'NHAVA SHEVA' else 'JEBEL ALI' end, current_date - 40, now() - interval '30 days', now() - interval '20 days', current_date - 30, current_date - 20,
      case when n in (2, 5) then 'Collect' else 'Prepaid' end, '20GP', 1, ag, ag, 'Booked' from generate_series(1, 5) n;
  insert into booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) select k, b[n], c, 'sell', 100, 'INR' from generate_series(1, 5) n, unnest(array['Ocean freight', 'THC']) c;
  insert into invoices (id, tenant_id, booking_id, type, doc_kind, invoice_no, erp_ref, series, invoice_date, total_inr, grand_total, currency, status, made_in_erp, bill_type) values (iv, k, b[3], 'AR', 'Proforma', 'TCROSS-PF', 'TCROSS-PF', 'TEST', current_date, 100, 100, 'INR', 'Draft', true, 'local');
  set local session_replication_role = origin;

  perform pg_temp.eq('Prepaid cross trade waits for its freight only', pg_temp.asks(b[1]), 'freight');
  perform pg_temp.eq('Collect cross trade waits for the agent only', pg_temp.asks(b[2]), 'agent');
  perform pg_temp.eq('a local invoice made anyway has to be paid', pg_temp.asks(b[3]), 'freight,inv:' || iv);
  perform pg_temp.eq('an export asks for both, as before', pg_temp.asks(b[4]), 'freight,local');
  perform pg_temp.eq('an import asks for both, as before', pg_temp.asks(b[5]), 'freight,local');
  select string_agg(coalesce((select missing_part from _kl_unbilled(k) u where u.booking_id = b[n]), '-'), ' ' order by n) into r from generate_series(1, 5) n;
  perform pg_temp.eq('bookings to invoice', r, 'freight - freight both both');
  select string_agg(round(f.coming)::text, ' ' order by n) into r from generate_series(1, 5) n join _kl_nv_funds(k) f on f.booking_id = b[n];
  perform pg_temp.eq('money still to come', r, '100 0 100 200 200');
  select string_agg((('Local invoice' = any (q.missing)))::text, ' ' order by n) into r from generate_series(1, 5) n cross join lateral _kl_nv_profit_all(k, b[n]) q where q.booking_id = b[n];
  perform pg_temp.eq('the profit asks for the local invoice', r, 'false false false true true');
  select string_agg((('no invoice was made on it' = any (q.blockers)))::text, ' ' order by n) into r from generate_series(1, 5) n cross join lateral _kl_close_state(b[n]) q;
  perform pg_temp.eq('closing waits for an invoice', r, 'true false false true true');

  -- what the people read: My work, the booking top, the bookings to invoice, the weekly check and the morning summary
  perform pg_temp.be(sud);
  if exists (select 1 from jsonb_array_elements(kl_my_work() -> 'rows') j where j::text ~ 'TCROSS-[12]"' and j::text ~* 'local') then raise exception 'My work still asks for a local invoice'; end if;
  if not exists (select 1 from jsonb_array_elements(kl_my_work() -> 'rows') j where j::text ~ 'TCROSS-4"' and j::text ~* 'local') then raise exception 'My work forgets the export'; end if;
  if kl_booking_glance(b[1])::text ~* 'local invoice' or kl_booking_glance(b[2])::text ~* 'local invoice' or kl_booking_glance(b[4])::text !~* 'local' then raise exception 'the booking top'; end if;
  if kl_bl_release_problem(b[2]) ~* 'local' or kl_bl_release_problem(b[4]) !~* 'local' then raise exception 'the refusal of the BL: %', kl_bl_release_problem(b[2]); end if;
  -- step 4 of the BL maker and the checks an Admin sees before he approves a BL read this one answer
  if kl_bl_checks(b[1]) #>> '{paid,problem}' !~* 'freight' or kl_bl_checks(b[1]) #>> '{paid,problem}' ~* 'local' or coalesce(kl_bl_checks(b[2]) #>> '{paid,problem}', '') ~* 'local' or kl_bl_checks(b[4]) #>> '{paid,problem}' !~* 'local' then
    raise exception 'the BL maker: % | % | %', kl_bl_checks(b[1]) -> 'paid', kl_bl_checks(b[2]) -> 'paid', kl_bl_checks(b[4]) -> 'paid'; end if;
  perform set_config('role', 'postgres', true);
  if exists (select 1 from _kl_chk_money(k, current_date) c where c::text like '%TCROSS-1%' and c::text ~* 'local invoice') or exists (select 1 from _kl_mng_accounts(k, current_date) c where c::text ~ 'TCROSS-[12]' and c::text ~* 'local invoice') then raise exception 'a report still asks for it'; end if;

  -- the mark goes with the ports
  perform pg_temp.be(sid); r := null;
  begin update bookings set pol = 'NHAVA SHEVA' where id = b[1]; exception when others then r := sqlerrm; end;
  if r is null or r !~ 'cross trade' then raise exception 'a cross trade got a port in India: %', coalesce(r, 'nothing said'); end if;
  update bookings set pol = 'JEBEL ALI', pod = 'SOHAR' where id = b[1]; perform pg_temp.eq('other foreign ports are fine', (select pol from bookings where id = b[1]), 'JEBEL ALI');
  perform set_config('role', 'postgres', true);
  raise notice 'ok cross trades';
end $$;
rollback;
