-- A second run stops here and changes nothing; 3695_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3695 and signature = '(done)') then raise exception '3695 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3695 (C10): the small booking switches (booking_small). The screens carry most of it (SI and VGM cut-offs, customer reference, tidy Hazardous card, "is also the consignee", call icon). Here: a Kinetic
-- freight import that goes on after its POD, to an ICD or to a port such as Hazira, has no job order step, by the same test as at RKS (3430). Steps ticked already stay in the history.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3695: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3695, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap('public.ff_steps_raw(uuid)', $a$'imp_job_order' and public.is_rks_tenant(s.tenant_id)$a$, $b$'imp_job_order' and public.feature_on(s.tenant_id, 'booking_small')$b$);
select pg_temp.swap('public.rks_booking_stages(uuid[])', $a$ls.code <> 'imp_job_order' or not public.is_rks_tenant(t.tenant_id)$a$, $b$ls.code <> 'imp_job_order' or not public.feature_on(t.tenant_id, 'booking_small')$b$);

insert into public._functions_before (migration, signature, body) values (3695, '(done)', 'select 1');
notify pgrst, 'reload schema';
