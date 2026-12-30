-- 4049: a debit note to an agent without a tax invoice is made and read by Admins only (RKS and Kinetic). Run on a copy; it rolls back.
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin update public.profiles set active_tenant_id = t where id = u; perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false); end $$;
do $$ declare r record; w record; v_adm uuid; v_id uuid; n int; j jsonb; begin
  for r in select distinct on (a.tenant_id) a.tenant_id t, a.party_id party, f.id ff from public.agents a join public.ff_shipments f on f.agent_ref = a.id and f.deleted_at is null
            where a.party_id is not null and a.tenant_id in ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '346b813c-572d-487a-ba55-e800f04753fd') order by a.tenant_id, f.id loop
    select user_id into v_adm from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = r.t and m.role = 'admin' and p.status = 'Active' limit 1;
    j := jsonb_build_object('doc_type','debit_note','ff_shipment_id',r.ff,'party_id',r.party,'invoice_date',current_date,'currency','USD','exchange_rate',90,'against_invoice_id',null,
      'lines',jsonb_build_array(jsonb_build_object('particulars','TEST charge','qty',1,'uom','NOS','rate',10,'currency','USD','ex_rate',90,'discount',0,'discount_pct',0,'gst_rate',0)));
    perform pg_temp.be(v_adm, r.t); set local role authenticated; v_id := public.save_invoice(j);
    select count(*) into n from public.invoices where id = v_id; if n <> 1 then raise exception 'BAD the Admin cannot read the note'; end if; reset role;
    for w in select m.user_id u, p.name from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = r.t and m.role <> 'admin' and p.status = 'Active' loop
      perform pg_temp.be(w.u, r.t); set local role authenticated;
      select (select count(*) from public.invoices where id = v_id) + (select count(*) from public.invoice_lines where invoice_id = v_id) + (select count(*) from public.agent_debit_notes) + (select count(*) from public.soa_agent_extras) into n;
      if n <> 0 then raise exception 'BAD % reads a debit note to an agent', w.name; end if;
      begin perform public.save_invoice(j); raise exception 'BAD % made a debit note to an agent', w.name; exception when insufficient_privilege then raise notice 'OK %: %', left(w.name, 9), sqlerrm; end;
      reset role;
    end loop;
  end loop;
end $$;
rollback;
