-- 1532 proof: run 19 Dec on live in a rolled-back block, 6 of 6 ok (override set with session_replication_role = replica to skip its guard). The applied file and the undo are pasted in.
begin;
create temp table proof(n int, what text, ok boolean, detail text);
insert into proof select 0, 'md5 before', true, md5(pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure)) || ' ' || md5(pg_get_functiondef('public.rks_tax_invoice_check(uuid)'::regprocedure));
-- 1532 (change 10 follow-up, 19 Dec 2026): one list with the RKS Paid-first rule (1610/1611, built the same morning).
-- 1611 already asks for "TDS declaration pending" with the payment (and an Admin can allow the Tax Invoice without payment or TDS).
-- So on RKS the TDS letter is left to 1611: it is no longer counted twice, and an Admin's allow is not undone by 1530.
-- The 1530 refusal now names the papers/KYC and, on RKS, what 1611 still waits for, in one message.
do $do$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) into v_def;
  if position('-- 1532:' in v_def) > 0 then return; end if;
  v_old := $o$    declare v_dm jsonb := public._ff_docs_missing(inv.ff_shipment_id, inv.party_id);
    begin
      if v_dm is not null and jsonb_array_length(v_dm -> 'missing') > 0 then
        raise exception 'Missing: %. The proforma stays as it is; the Tax Invoice can be created once these are in.',
          (select string_agg(x, ', ') from jsonb_array_elements_text(v_dm -> 'missing') x) using errcode = 'restrict_violation';
      end if;
    end;$o$;
  v_new := $n$    -- 1532: on RKS the TDS letter is 1611's "TDS declaration"; the message also names what 1611 still waits for
    declare v_dm jsonb := public._ff_docs_missing(inv.ff_shipment_id, inv.party_id); v_rk boolean := public._rks_tenant(inv.tenant_id); v_m text[];
    begin
      select coalesce(array_agg(x), '{}') into v_m from jsonb_array_elements_text(coalesce(v_dm -> 'missing', '[]')) x where not (v_rk and x = 'TDS letter');
      if cardinality(v_m) > 0 then
        if v_rk and inv.tax_override_at is null then v_m := v_m || public._rks_pay_missing(inv.id); end if;
        raise exception 'Missing: %. The proforma stays as it is; the Tax Invoice can be created once these are in.',
          array_to_string(v_m, ', ') using errcode = 'restrict_violation';
      end if;
    end;$n$;
  if position(v_old in v_def) = 0 then raise exception '1532: the 1530 block in create_tax_invoice has changed'; end if;
  execute replace(v_def, v_old, v_new);

  select pg_get_functiondef('public.rks_tax_invoice_check(uuid)'::regprocedure) into v_def;
  v_old := $o$from jsonb_array_elements_text(v_docs -> 'missing') x;$o$;
  if position(v_old in v_def) > 0 then
    execute replace(v_def, v_old, $n$from jsonb_array_elements_text(v_docs -> 'missing') x where x <> 'TDS letter'; -- 1532: 1611 asks for it as the TDS declaration$n$);
  end if;
end $do$;

do $p$
declare v_inv uuid := '33e28ad5-20da-45c3-80e0-ea2e0beedabe'; v_me uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2'; t uuid; e text; j jsonb;
begin
  select tenant_id into t from invoices where id = v_inv;
  update profiles set active_tenant_id = t where id = v_me;
  perform set_config('request.jwt.claims', json_build_object('sub', v_me, 'role', 'authenticated')::text, true);
  begin perform create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
  insert into proof values (1, 'one message: papers then payment items', e like 'Missing: MBL, HBL, IGM no., Arrival notice, Payment pending%', e);
  j := rks_tax_invoice_check(v_inv);
  insert into proof values (2, 'check still reads, docs listed', jsonb_array_length(j -> 'docs') = 4, j::text);
  set local session_replication_role = replica;
  update invoices set tax_override_at = now() where id = v_inv;
  set local session_replication_role = origin;
  begin perform create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
  insert into proof values (3, 'Admin allow: payment items left out, papers still held', e = 'Missing: MBL, HBL, IGM no., Arrival notice. The proforma stays as it is; the Tax Invoice can be created once these are in.', e);
end $p$;
insert into proof select 4, 'rks check has the TDS filter', position('1532' in pg_get_functiondef('public.rks_tax_invoice_check(uuid)'::regprocedure)) > 0, '';
-- Undo 1532: back to the 1530 block and 1611's own rks_tax_invoice_check text.
do $do$
declare v_def text;
begin
  select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) into v_def;
  if position('-- 1532:' in v_def) > 0 then
    v_def := regexp_replace(v_def, '    -- 1532: on RKS.*?\n    end;', $r$    declare v_dm jsonb := public._ff_docs_missing(inv.ff_shipment_id, inv.party_id);
    begin
      if v_dm is not null and jsonb_array_length(v_dm -> 'missing') > 0 then
        raise exception 'Missing: %. The proforma stays as it is; the Tax Invoice can be created once these are in.',
          (select string_agg(x, ', ') from jsonb_array_elements_text(v_dm -> 'missing') x) using errcode = 'restrict_violation';
      end if;
    end;$r$, 's');
    execute v_def;
  end if;
  select pg_get_functiondef('public.rks_tax_invoice_check(uuid)'::regprocedure) into v_def;
  execute replace(v_def, $o$ where x <> 'TDS letter'; -- 1532: 1611 asks for it as the TDS declaration$o$, ';');
end $do$;

insert into proof select 5, 'md5 after undo', true, md5(pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure)) || ' ' || md5(pg_get_functiondef('public.rks_tax_invoice_check(uuid)'::regprocedure));
select * from proof order by n;
rollback;