-- 4050: a shipment on a debit note to an agent is not offered and not taken again until that note is cancelled. RKS and Kinetic NVOCC. Rolls back.
\set ON_ERROR_STOP 1
begin;
set local session_replication_role = replica;
insert into public.agent_papers_company (legal_name, address, tax_no, bank_name, account_no, swift) select 'TEST CO', 'TEST', 'TEST', 'TEST BANK', '1', 'TESTXXXX' where not exists (select 1 from public.agent_papers_company);
insert into public.fx_rates (tenant_id, currency, rate_date, rate_inr) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'USD', (now() at time zone 'Asia/Kolkata')::date, 90) on conflict do nothing;
set local session_replication_role = origin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin update public.profiles set active_tenant_id = t where id = u; perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false); perform set_config('app.auth_tenant_c', '', false); end $$;
do $$ declare r record; l jsonb; f jsonb; two jsonb; one jsonb; n jsonb; no text; begin
  for r in select * from (values ('1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, 'freight'), ('346b813c-572d-487a-ba55-e800f04753fd', 'nvocc')) v(t, k) loop
    perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', r.t);
    for one in select to_jsonb(a) from public.agents a where a.tenant_id = r.t loop
      l := public.agent_debit_note_bls(r.k, (one ->> 'id')::uuid);
      select coalesce(jsonb_agg(x), '[]') into f from jsonb_array_elements(l) x where x ->> 'on_note' is null;
      exit when jsonb_array_length(f) >= 3 and jsonb_array_length(public.agent_debit_note_check(r.k, (one ->> 'id')::uuid, '2026-12-01') -> 'missing') = 0;
      f := null;
    end loop;
    if f is null then raise notice 'SKIP %: no agent with three free shipments and nothing missing', r.k; continue; end if;
    two := jsonb_build_array(f -> 0 -> 'id', f -> 1 -> 'id');
    n := public.agent_debit_note_make(jsonb_build_object('kind', r.k, 'agent_id', one -> 'id', 'month', '2026-12-01', 'bls', two, 'lines', '[{"what":"TEST","amount":5}]'::jsonb)); no := n ->> 'invoice_no';
    if (select count(*) from jsonb_array_elements(public.agent_debit_note_bls(r.k, (one ->> 'id')::uuid)) x where x ->> 'on_note' = no) <> 2 then raise exception 'BAD %: the two are not marked', r.k; end if;
    begin perform public.agent_debit_note_make(jsonb_build_object('kind', r.k, 'agent_id', one -> 'id', 'month', '2026-12-01', 'bls', jsonb_build_array(f -> 1 -> 'id', f -> 2 -> 'id'), 'lines', '[{"what":"TEST","amount":5}]'::jsonb)); raise exception 'BAD %: taken twice', r.k;
    exception when check_violation then if sqlerrm not like '%already on debit note ' || no || '%' then raise; end if; raise notice 'OK %: %', r.k, sqlerrm; end;
    perform public.agent_debit_note_cancel((n ->> 'id')::uuid, 'TEST');
    if exists (select 1 from jsonb_array_elements(public.agent_debit_note_bls(r.k, (one ->> 'id')::uuid)) x where x ->> 'on_note' = no) then raise exception 'BAD %: still marked after the cancel', r.k; end if;
    n := public.agent_debit_note_make(jsonb_build_object('kind', r.k, 'agent_id', one -> 'id', 'month', '2026-12-01', 'bls', two, 'lines', '[{"what":"TEST","amount":5}]'::jsonb));
    raise notice 'OK %: free after the cancel, now on %', r.k, n ->> 'invoice_no';
  end loop;
end $$;
rollback;
