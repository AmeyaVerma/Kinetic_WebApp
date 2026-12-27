-- A second run stops here and changes nothing; 4005_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4005 and signature = '(done)') then raise exception '4005 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4005 (28 Dec 2026, asked by Siddharth), RKS and Kinetic: the payment advice of a customer's advance is uploaded once, when the advance is recorded.
-- Each receipt made from that advance carries the same advice, so guard_rks_receipt lets it through. The guard itself is not changed: no payment without an advice or a bank line.
-- A payment kept as credit when its invoice is deleted takes its advice along, or the bank line it was matched to (bank_line).
insert into public._functions_before (migration, signature, body)
select 4005, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.party_advance_add(uuid,text,date,text,numeric,numeric,text,text,text)', 'public.party_advance_apply(uuid,uuid,numeric)', 'public.rks_admin_delete_invoice(uuid,text,text,boolean)']) x;

alter table public.party_advances add column if not exists proof_path text, add column if not exists proof_name text, add column if not exists bank_line text;

do $do$
declare d text; n text; r record;
begin
  -- 1. recording: two more fields, the advice is a must for money received where receipts need one
  d := pg_get_functiondef('public.party_advance_add(uuid,text,date,text,numeric,numeric,text,text,text)'::regprocedure);
  for r in select * from (values
    (1, 'p_note text)', 'p_note text, p_proof_path text DEFAULT NULL::text, p_proof_name text DEFAULT NULL::text)'),
    (2, 'p_note text DEFAULT NULL::text)', 'p_note text DEFAULT NULL::text, p_proof_path text DEFAULT NULL::text, p_proof_name text DEFAULT NULL::text)')) v(k, a, b) loop
    if strpos(d, r.a) > 0 then n := replace(d, r.a, r.b); exit; end if;
  end loop;
  if n is null then raise exception '4005: party_advance_add is not as expected (fields).'; end if;
  d := n;
  n := replace(d, $a$  if public.feature_on(v_t, 'cash_limit') then -- 3665$a$, $b$  if p_proof_path is not null and (split_part(p_proof_path, '/', 1) <> v_t::text or split_part(p_proof_path, '/', 2) <> 'receipts') then raise exception 'The payment advice is not in the receipts folder.' using errcode = 'restrict_violation'; end if;
  if p_direction = 'Received' and public._rks_pay_rules(v_t) and coalesce(trim(p_proof_path), '') = '' then -- 4005
    raise exception 'Upload the payment advice (screenshot or PDF). An advance is not recorded without it.' using errcode = 'restrict_violation';
  end if;
  if public.feature_on(v_t, 'cash_limit') then -- 3665$b$);
  if n = d then raise exception '4005: party_advance_add is not as expected (check).'; end if; d := n;
  n := replace(d, 'mode, reference, note, created_by_name)', 'mode, reference, note, created_by_name, proof_path, proof_name)');
  if n = d then raise exception '4005: party_advance_add is not as expected (insert).'; end if; d := n;
  n := replace(d, $a$nullif(trim(p_note), ''), coalesce(v_me, 'Finance'))$a$, $b$nullif(trim(p_note), ''), coalesce(v_me, 'Finance'), nullif(trim(p_proof_path), ''), nullif(trim(p_proof_name), ''))$b$);
  if n = d then raise exception '4005: party_advance_add is not as expected (values).'; end if;
  drop function public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text);
  execute n;
  -- 2. using it: the receipt carries the advice of the advance
  d := pg_get_functiondef('public.party_advance_apply(uuid,uuid,numeric)'::regprocedure);
  n := replace(d, $a$'Other', v_ref, 0, null, null, null, 'From the advance of '$a$, $b$'Other', v_ref, 0, null, a.proof_path, a.proof_name, 'From the advance of '$b$);
  if n = d then raise exception '4005: party_advance_apply is not as expected (receipt).'; end if; d := n;
  n := replace(d, $a$  if a.direction = 'Received' then$a$, $b$  if a.direction = 'Received' then
    if a.proof_path is null and a.bank_line is null and public._rks_pay_rules(a.tenant_id) then raise exception 'This advance has no payment advice. Void it and record it again with the advice.' using errcode = 'restrict_violation'; end if; -- 4005$b$);
  if n = d then raise exception '4005: party_advance_apply is not as expected (check).'; end if; d := n;
  n := replace(d, $a$    perform set_config('app.advance_apply', '1', true);$a$, $b$    perform set_config('app.advance_apply', '1', true);
    if a.proof_path is null and a.bank_line is not null then perform set_config('app.bank_match', '1', true); end if; -- 4005: the bank line is the proof$b$);
  if n = d then raise exception '4005: party_advance_apply is not as expected (bank line).'; end if; d := n;
  n := replace(d, $a$    perform set_config('app.advance_apply', '', true);$a$, $b$    perform set_config('app.advance_apply', '', true); perform set_config('app.bank_match', '', true);$b$);
  if n = d then raise exception '4005: party_advance_apply is not as expected (bank line, after).'; end if;
  execute n;
  -- 3. an invoice deleted with its payment kept as credit
  d := pg_get_functiondef('public.rks_admin_delete_invoice(uuid,text,text,boolean)'::regprocedure);
  n := replace(d, $a$where u.receipt_id = x.id) as from_adv$a$, $b$where u.receipt_id = x.id) as from_adv,
           (select l.txn_id from public.bank_txn_links l where l.receipt_id = x.id and l.removed_at is null limit 1) as bank_line$b$);
  if n = d then raise exception '4005: rks_admin_delete_invoice is not as expected (receipts).'; end if; d := n;
  n := replace(d, 'mode, reference, note, created_by_name)', 'mode, reference, note, created_by_name, proof_path, proof_name, bank_line)');
  if n = d then raise exception '4005: rks_admin_delete_invoice is not as expected (insert).'; end if; d := n;
  n := replace(d, $a$' was deleted', 300), coalesce(v_me, 'Admin'))$a$, $b$' was deleted', 300), coalesce(v_me, 'Admin'), r.proof_path, r.proof_name, r.bank_line)$b$);
  if n = d then raise exception '4005: rks_admin_delete_invoice is not as expected (values).'; end if;
  execute n;
end $do$;
revoke all on function public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text, text, text) from public, anon;
grant execute on function public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text, text, text) to authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (4005, '(done)', 'select 1');
notify pgrst, 'reload schema';
