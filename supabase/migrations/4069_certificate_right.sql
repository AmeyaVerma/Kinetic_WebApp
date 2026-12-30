-- 4069 (kr/122, siddharth, 30 Dec 2026: "sudarshan sir cannot make freight certificate? FIX IT NOW"). RKS and Kinetic, freight forwarding and NVOCC.
-- Making a freight certificate asked for the rights to generate and issue every document (DO, HBL draft, arrival notice). Now there is one right for the freight certificate only,
-- "Make the freight certificate", and Sudarshan has it in both companies. Whoever could make one before still can; no other right changes.
-- After 4067. Undo: 4069_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $once$ begin
  if exists (select 1 from public._functions_before where migration = 4069) then raise exception '4069 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4067) then raise exception 'Run 4067 first. Nothing was changed.'; end if;
end $once$;
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4069, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
select 'rb.documents.freight_cert.use', c.company, c.page, 'Make the freight certificate, no other document: do', c.kind, c.requires, 4330 from public.access_catalogue c where c.key = 'rb.documents.issue.use';
insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select 'rb.documents.freight_cert.use', i.company_id, 'Make the freight certificate, no other document: do', i.page, i.kind, false, false, i.needs, 4330 from public.access_items i where i.key = 'rb.documents.issue.use';
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, 'rb.documents.freight_cert.use', '4069: Siddharth, 30 Dec, freight certificate'
  from public.memberships m join public.tenants t on t.id = m.tenant_id
 where m.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and m.role = 'staff' and t.company_kind in ('rks', 'kinetic');

create function public._may_cert() returns boolean language sql stable security definer set search_path = '' as $f$
  select public.is_staff() and not public._portal_fenced() and public.acc_gate('rb.documents.freight_cert.use', false) $f$;
revoke all on function public._may_cert() from public, anon;
grant execute on function public._may_cert() to authenticated;

select pg_temp.swap('public.ff_cert_freight(uuid)', $o$public.can('rb.documents.generate.use')$o$, $n$(public.can('rb.documents.generate.use') or public._may_cert())$n$);
select pg_temp.swap('public.save_ff_doc_draft(uuid,text,jsonb)', $o$if not public.acc_gate('rb.documents.generate.use', false) then$o$, $n$if not (public.acc_gate('rb.documents.generate.use', false) or coalesce(p_kind, '') = 'FREIGHT_CERT' and public._may_cert()) then$n$);
select pg_temp.swap('public.discard_ff_doc_draft(uuid,text)', $o$if not public.acc_gate('rb.documents.generate.use', false) then$o$, $n$if not (public.acc_gate('rb.documents.generate.use', false) or coalesce(p_kind, '') = 'FREIGHT_CERT' and public._may_cert()) then$n$);
select pg_temp.swap('public.issue_ff_document(uuid,text,text,integer,jsonb,text,text,bigint)', $o$if not public.acc_gate('rb.documents.issue.use', false) then$o$, $n$if not (public.acc_gate('rb.documents.issue.use', false) or coalesce(p_kind, '') = 'FREIGHT_CERT' and public._may_cert()) then$n$);
select pg_temp.swap('public.cert_sign_start(text)', $o$if not public.acc_gate('rb.documents.issue.use', false) then$o$, $n$if not (public.acc_gate('rb.documents.issue.use', false) or public._may_cert()) then$n$);
select pg_temp.swap('public._kl_cert_booking(uuid)', $o$not public.can_write_documents()$o$, $n$not (public.can_write_documents() or public._may_cert())$n$);
-- the guard on the two tables themselves: the certificate only, never an uploaded paper
select pg_temp.swap('public.guard_key_edit()', $o$  raise exception 'You do not have access to change this. Ask an Admin to tick it for you.'$o$, $n$  if v_row ->> 'slot' = 'FREIGHT_CERT' and (tg_table_name = 'ff_doc_drafts' or tg_table_name = 'ff_doc_files' and v_row ->> 'kind' = 'issued') and public._may_cert() then return coalesce(new, old); end if;
  raise exception 'You do not have access to change this. Ask an Admin to tick it for you.'$n$);

create policy "certificate drafts read" on public.ff_doc_drafts for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and slot = 'FREIGHT_CERT' and (select public._may_cert()));
create policy "certificate files insert" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[3] = 'FREIGHT_CERT' and (select public._may_cert()));
create policy "certificate files insert nvocc" on storage.objects for insert to authenticated with check (bucket_id = 'generated-documents' and (storage.foldername(name))[2] = 'freight_cert' and (select public._may_cert())
  and exists (select 1 from public.bookings b where b.id::text = (storage.foldername(objects.name))[1] and b.tenant_id = (select public.auth_tenant_id())));

insert into public._functions_before (migration, signature, body) values (4069, '(done)', 'select 1');
notify pgrst, 'reload schema';
