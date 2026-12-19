-- 1531 proof (run 19 Dec on live in a rolled-back block, 6 of 6 ok). Paste 1531 above the temp table, run as one query.
begin;
-- @@MIGRATION 1531@@
create temp table proof(n int, what text, ok boolean, detail text);
do $p$
declare v_ff uuid := 'da267a5e-88f2-48e6-a7de-ed1c517207a5'; v_inv uuid := '33e28ad5-20da-45c3-80e0-ea2e0beedabe'; v_party uuid; t uuid; j jsonb; e text; g record;
  v_me uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2';
begin
  select party_id, tenant_id into v_party, t from invoices where id = v_inv;
  update profiles set active_tenant_id = t where id = v_me;
  perform set_config('request.jwt.claims', json_build_object('sub', v_me, 'role', 'authenticated')::text, true);
  insert into proof values (-1, 'tenant RKS', auth_tenant_id() = t, '');
  select * into g from party_kyc_gate_row(v_party);
  insert into proof values (0, 'party blocked by change 5 (switch on)', g.blocked, g.status);
  insert into proof values (1, 'booking is running (made before switch-on)', ff_kyc_running(v_ff), '');
  j := ff_docs_missing(v_ff, v_party);
  insert into proof values (2, 'running booking: KYC is a grey note, not in missing', (j ->> 'kyc') is null and (j ->> 'kyc_note') is not null, j::text);
  update company_settings set kyc_block_since = '2000-01-01' where tenant_id = t;
  j := ff_docs_missing(v_ff, v_party);
  insert into proof values (3, 'not running: KYC joins missing', (j -> 'missing') ? (j ->> 'kyc'), j::text);
  begin perform create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
  insert into proof values (4, 'one Missing message with papers and KYC', e like 'Missing: MBL%KYC%', e);
end $p$;
select * from proof order by n;
rollback;
