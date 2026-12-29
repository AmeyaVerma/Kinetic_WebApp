-- A rejection (SQL 4042): the sender and everybody who had approved it, or approved it ahead, are told; the one who rejects is not; no comment is needed.
-- Run on a local copy that has 4042 and a proforma waiting at RKS; everything is undone at the end:
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/approvals/reject-db.sql
begin;
do $t$
declare a public.rks_invoice_approvals%rowtype; u1 uuid; u2 uuid; u3 uuid; v jsonb; n int; t0 timestamptz := now();
begin
  select x.* into a from public.rks_invoice_approvals x join public.tenants t on t.id = x.tenant_id where x.status = 'Waiting' and t.name like 'RKS%' and x.pre_approved_at is null
    and not exists (select 1 from public.rks_invoice_approval_steps s where s.approval_id = x.id) order by x.sent_at limit 1;
  if a.id is null then raise exception 'No proforma waits at RKS on this copy.'; end if;
  u1 := public._rks_appr_user(a.tenant_id, 1); u2 := public._rks_appr_user(a.tenant_id, 2); u3 := public._rks_appr_user(a.tenant_id, 3);
  update public.profiles set active_tenant_id = a.tenant_id where id in (u1, u2, u3);
  -- the final checker approves ahead, the first checker approves, the second rejects without a word
  perform set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true); perform public.rks_invoice_pre_approve(a.id, true, null, a.fingerprint);
  perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true); v := public.rks_invoice_approval_decide(a.id, true, null, a.fingerprint);
  if v ->> 'result' <> 'next' then raise exception 'first approval: %', v; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true); v := public.rks_invoice_approval_decide(a.id, false, null, a.fingerprint);
  if v ->> 'result' <> 'rejected' then raise exception 'rejection without a comment: %', v; end if;
  select count(*) into n from public.notifications where created_at >= t0 and type = 'request_decided' and link like '%' || a.id and title like '%you approved was rejected%' and user_id in (u1, u3);
  if n <> 2 then raise exception 'those who had approved: % told, expected 2', n; end if;
  select count(*) into n from public.notifications where created_at >= t0 and type = 'request_decided' and link like '%' || a.id and user_id = a.sent_by;
  if n <> 1 then raise exception 'the sender: % notices, expected 1', n; end if;
  select count(*) into n from public.notifications where created_at >= t0 and type = 'request_decided' and link like '%' || a.id and user_id = u2;
  if n <> 0 then raise exception 'the one who rejected was told too'; end if;
  raise notice 'reject-db: ok';
end $t$;
rollback;
