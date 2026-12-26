-- A second run stops here and changes nothing; 3686_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3686 and signature = '(done)') then raise exception '3686 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3686 (C4): each person at Kinetic gets the alerts of their own job (switch alerts_by_job), as at RKS since 3382: documents, containers with the DO desk, accounts, admins. Somebody with none of these
-- jobs still sees everything. The NVOCC warnings of the triangle at the top get their jobs here too. RKS gets the list it had: the NVOCC kinds do not exist there.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3686: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3686, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap('public.rks_hidden_alerts()', $a$not public.is_rks_tenant(v_t) then$a$, $b$not public.feature_on(v_t, 'alerts_by_job') then$b$);
select pg_temp.swap('public.rks_hidden_alerts()', $a$where not k.jobs && v_me);$a$, $b$where not k.jobs && v_me)
    || case when public.is_rks_tenant(v_t) then '{}'::text[] else (select coalesce(array_agg(k.kind), '{}') from (values
    ('kl_cutoff', '{docs,box,admin}'::text[]), ('kl_box_out', '{box,admin}'), ('kl_free_ending', '{box,admin}'), ('kl_cro_expired', '{docs,box,admin}'), ('kl_msds', '{docs,admin}'), ('kl_mnr_waiting', '{box,admin}'), ('kl_port_short', '{box,admin}'), ('kl_agreement', '{admin}'),
    ('free_days', '{box,admin}')) k(kind, jobs) where not k.jobs && v_me) end;$b$);

insert into public._functions_before (migration, signature, body) values (3686, '(done)', 'select 1');
notify pgrst, 'reload schema';
