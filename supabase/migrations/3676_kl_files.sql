-- A second run stops here and changes nothing; 3676_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3676 and signature = '(done)') then raise exception '3676 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3676 Freight files at Kinetic, as at RKS (3400): a wrongly filed paper is moved, a removal needs a reason and can be put back, the same file on another booking is noticed. Switch: file_rules.
-- At Kinetic an issued House BL, CRO or DO, surrender proof and invoice papers are never moved or removed, by anyone. RKS keeps its own rule. A file that says draft in the House BL's place is
-- not an issued BL: it goes to the draft's place.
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

create or replace function public._ff_doc_never(p_id uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when not public._kl_feature(f.tenant_id, 'file_rules') then null
    when f.slot = 'HBL' and (f.kind = 'issued' or not (coalesce(f.payload ->> 'original_name', substring(f.storage_path from '/\d{10,}-([^/]+)$'), f.file_name) ~* '(^|[^a-z])(draft|dft)([^a-z]|$)'
         or exists (select 1 from public.bl_checks c where c.doc_file_id = f.id and c.read ->> '_text' ~* '\mDRAFT\M(?!\s+SURVEY)'))) then 'An issued House BL is never moved or removed.'
    when f.slot = 'DO' then 'An issued DO is never moved or removed.'
    when f.slot in ('CRO', 'CRO_FILE') then 'An issued CRO is never moved or removed.'
    when f.slot = 'STEP_FILE' and f.payload ->> 'step_code' ~ 'surrender' then 'The proof of how a BL was let go is never moved or removed.'
    when public._accounts_slot(f.slot) then 'Invoice papers are never moved or removed.' end
  from public.ff_doc_files f where f.id = p_id $$;
create or replace function public.ff_docs_never(p_ff uuid) returns table(id uuid, why text) language sql stable security definer set search_path to 'public' as $$
  select f.id, public._ff_doc_never(f.id) from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and public._kl_feature(f.tenant_id, 'file_rules')
     and public.is_staff() and public.acc_gate('rb.documents.view', false) and public._ff_doc_never(f.id) is not null $$;
revoke all on function public._ff_doc_never(uuid) from public, anon, authenticated;
revoke all on function public.ff_docs_never(uuid) from public, anon; grant execute on function public.ff_docs_never(uuid) to authenticated;
select pg_temp.swaps(3676, 'public.delete_ff_doc_file(uuid,text)', 'if public.is_rks_tenant(public.auth_tenant_id()) then -- 3400', $b$if public._ff_doc_never(p_id) is not null then raise exception '%', public._ff_doc_never(p_id) using errcode = 'insufficient_privilege'; end if; -- 3676
  if public.feature_on(public.auth_tenant_id(), 'file_rules') then -- 3400$b$, 'if public.is_rks_tenant(public.auth_tenant_id()) or public._own_step_file', $b$if public.feature_on(public.auth_tenant_id(), 'file_rules') or public._own_step_file$b$);
select pg_temp.swap(3676, 'public.removed_ff_doc_files(uuid)', 'public.is_rks_tenant(f.tenant_id)', $b$public.feature_on(f.tenant_id, 'file_rules')$b$);
select pg_temp.swap(3676, 'public.ff_same_file_elsewhere(uuid,text,bigint)', 'public.is_rks_tenant(f.tenant_id)', $b$public.feature_on(f.tenant_id, 'file_rules')$b$);
select pg_temp.swaps(3676, 'public.move_ff_doc_file(uuid,text,text)', 'public.is_rks_tenant(f.tenant_id)', $b$public.feature_on(f.tenant_id, 'file_rules')$b$, 'v_no := public._doc_take_off_no(p_id);', 'v_no := coalesce(public._ff_doc_never(p_id), public._doc_take_off_no(p_id));');

insert into public._functions_before (migration, signature, body) values (3676, '(done)', 'select 1');
notify pgrst, 'reload schema';
