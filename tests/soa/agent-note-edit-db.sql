-- 4051: correcting a debit note to an agent. RKS freight and Kinetic NVOCC. Run on a copy with 4043 to 4051; it rolls back.
\set ON_ERROR_STOP 1
begin;
set local session_replication_role = replica;
insert into public.agent_papers_company (legal_name, address, tax_no, bank_name, account_no, swift) select 'TEST CO', 'TEST', 'TEST', 'TEST BANK', '1', 'TESTXXXX' where not exists (select 1 from public.agent_papers_company);
insert into public.fx_rates (tenant_id, currency, rate_date, rate_inr) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'USD', (now() at time zone 'Asia/Kolkata')::date, 90) on conflict do nothing;
set local session_replication_role = origin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin update public.profiles set active_tenant_id = t where id = u; perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false); perform set_config('app.auth_tenant_c', '', false); end $$;
create function pg_temp.no(q text, want text) returns void language plpgsql as $$ begin begin execute q; exception when others then if sqlerrm !~* want then raise exception 'BAD other: %', sqlerrm; end if; raise notice 'OK refused: %', sqlerrm; return; end; raise exception 'BAD went through: %', left(q, 120); end $$;
create function pg_temp.line(i uuid) returns table(amount numeric, txt text, bk uuid) language sql as $$ select e.amount, e.narration, e.ff_shipment_id from public.soa_agent_extras e where e.debit_note_id = i union all select l.kinetic_due, l.what, l.booking_id from public.kl_settlement_lines l where l.debit_note_id = i and not coalesce(l.removed, false) $$;
do $$ declare r record; ag uuid; f jsonb; n jsonb; i uuid; o public.agent_debit_notes%rowtype; a public.agent_debit_notes%rowtype; e jsonb; x record; w uuid; other uuid; begin
  for r in select * from (values ('1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, 'freight'), ('346b813c-572d-487a-ba55-e800f04753fd', 'nvocc')) v(t, k) loop
    perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', r.t); f := null;
    for ag in select id from public.agents where tenant_id = r.t loop
      select jsonb_agg(z) into f from jsonb_array_elements(public.agent_debit_note_bls(r.k, ag)) z where z ->> 'on_note' is null;
      exit when jsonb_array_length(f) >= 4 and jsonb_array_length(public.agent_debit_note_check(r.k, ag, '2026-12-01') -> 'missing') = 0; f := null;
    end loop;
    if f is null then raise exception 'BAD %: no agent to test with', r.k; end if;
    n := public.agent_debit_note_make(jsonb_build_object('kind', r.k, 'agent_id', ag, 'month', '2026-12-01', 'bls', jsonb_build_array(f -> 0 -> 'id', f -> 1 -> 'id'), 'lines', '[{"what":"TEST","amount":5}]'::jsonb)); i := n ->> 'id';
    other := public.agent_debit_note_make(jsonb_build_object('kind', r.k, 'agent_id', ag, 'month', '2026-12-01', 'bls', jsonb_build_array(f -> 3 -> 'id'), 'lines', '[{"what":"TEST","amount":7}]'::jsonb)) ->> 'id';
    select * into o from public.agent_debit_notes where id = i;
    set local role authenticated;
    e := public.agent_debit_note_edit(i, null, jsonb_build_array(f -> 1 -> 'id', f -> 2 -> 'id'), jsonb_build_array(jsonb_build_object('what', 'TEST two', 'amount', 12.5, 'bl', f -> 2 ->> 'id'), jsonb_build_object('what', 'TEST all', 'amount', 30)));
    reset role;
    select * into a from public.agent_debit_notes where id = i; select * into x from pg_temp.line(i);
    if (a.invoice_no, a.invoice_date, a.month, a.agent_id, a.fx_rate, a.created_by_name, a.created_at) is distinct from (o.invoice_no, o.invoice_date, o.month, o.agent_id, o.fx_rate, o.created_by_name, o.created_at) then raise exception 'BAD something else changed'; end if;
    if a.amount <> 42.5 or x.amount <> 42.5 or a.amount_inr is distinct from round(42.5 * o.fx_rate, 2) or a.edited_by_name is null or jsonb_array_length(a.bls) <> 2 or (e ->> 'invoice_no') <> o.invoice_no then raise exception 'BAD amounts: % %', a, x; end if;
    if x.txt not like 'Debit note ' || o.invoice_no || ': TEST two, TEST all (%' or x.bk is not null or a.lines -> 0 ->> 'ref' <> f -> 2 ->> 'ref' then raise exception 'BAD line: %', x; end if;
    if (select count(*) from pg_temp.line(i)) <> 1 then raise exception 'BAD more than one line on the SOA'; end if;
    if exists (select 1 from jsonb_array_elements(public.agent_debit_note_bls(r.k, ag)) z where z ->> 'id' = f -> 0 ->> 'id' and z ->> 'on_note' is not null) then raise exception 'BAD the shipment taken off is not free'; end if;
    perform pg_temp.no(format('select public.agent_debit_note_edit(%L, null, %L, %L)', i, jsonb_build_array(f -> 0 -> 'id'), '[{"what":"x","amount":1}]'), 'after you opened it');
    perform pg_temp.no(format('select public.agent_debit_note_edit(%L, %L, %L, %L)', i, a.edited_at, jsonb_build_array(f -> 3 -> 'id'), '[{"what":"x","amount":1}]'), 'already on debit note');
    perform pg_temp.no(format('select public.agent_debit_note_edit(%L, %L, %L, %L)', i, a.edited_at, '[]', '[{"what":"x","amount":1}]'), 'Choose the shipments');
    perform pg_temp.no(format('select public.agent_debit_note_edit(%L, %L, %L, %L)', i, a.edited_at, jsonb_build_array(f -> 1 -> 'id'), '[{"what":"x","amount":0}]'), 'more than zero');
    perform public.agent_debit_note_edit(i, a.edited_at::text, jsonb_build_array(f -> 1 -> 'id'), '[{"what":"TEST one","amount":3}]'); select * into x from pg_temp.line(i);
    if x.amount <> 3 or x.bk::text <> f -> 1 ->> 'booking_id' then raise exception 'BAD one shipment: %', x; end if;
    select * into a from public.agent_debit_notes where id = i;
    perform public.agent_debit_note_edit(i, a.edited_at::text, jsonb_build_array(f -> 1 -> 'id'), '[{"what":"TEST one","amount":3}]');
    if (select edited_at from public.agent_debit_notes where id = i) <> a.edited_at then raise exception 'BAD saved with nothing changed'; end if;
    for w in select m.user_id from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = r.t and m.role <> 'admin' and p.status = 'Active' loop
      perform pg_temp.be(w, r.t); set local role authenticated; perform pg_temp.no(format('select public.agent_debit_note_edit(%L, %L, %L, %L)', i, a.edited_at, jsonb_build_array(f -> 1 -> 'id'), '[{"what":"x","amount":1}]'), 'does not exist|Admin'); reset role;
    end loop;
    perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', r.t);
    set local session_replication_role = replica; update public.soa_months set status = 'Finalised' where agent_id = ag and month = '2026-12-01'; update public.kl_settlements set status = 'sent' where agent_id = ag and month = '2026-12-01'; set local session_replication_role = origin;
    perform pg_temp.no(format('select public.agent_debit_note_edit(%L, %L, %L, %L)', i, a.edited_at, jsonb_build_array(f -> 1 -> 'id'), '[{"what":"x","amount":1}]'), 'already (approved|with the agent)');
    set local session_replication_role = replica; update public.soa_months set status = 'Draft' where agent_id = ag and month = '2026-12-01'; update public.kl_settlements set status = 'draft' where agent_id = ag and month = '2026-12-01'; set local session_replication_role = origin;
    perform public.agent_debit_note_cancel(i, 'TEST');
    perform pg_temp.no(format('select public.agent_debit_note_edit(%L, %L, %L, %L)', i, a.edited_at, jsonb_build_array(f -> 1 -> 'id'), '[{"what":"x","amount":1}]'), 'is cancelled');
    raise notice 'OK %: % corrected, SOA line with it', r.k, o.invoice_no;
  end loop;
end $$;
rollback;
