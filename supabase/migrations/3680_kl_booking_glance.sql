-- A second run stops here and changes nothing; 3680_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3680 and signature = '(done)') then raise exception '3680 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3680 (C1): the facts at the top of a Kinetic FREIGHT booking (rks_booking_glance, 3395), opened by the switch booking_top. RKS: the same answer as before, key by key.
-- At Kinetic the agent collects the freight on an import with a Prepaid House BL and an export with a Collect House BL (D1), so no freight invoice is missed there. Four facts more, only for
-- a company other than RKS: agent_collects, agent_on (the day the agent confirmed), terms_missing (the House BL says neither), credit_waiting (a credit note waits for an Admin's yes).
-- They are the reasons the DO gives itself (_rks_do_block_reason, 3522), so "What is left" and the release say the same. Words and dates only, never an amount.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3680: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3680, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap('public.rks_booking_glance(uuid)', $a$not public.is_rks_tenant(v_t)$a$, $b$not public.feature_on(v_t, 'booking_top')$b$);
select pg_temp.swap('public.rks_booking_glance(uuid)', $a$'today', v_today);$a$, $b$'today', v_today)
    || case when public.is_rks_tenant(v_t) then '{}'::jsonb else (
      select jsonb_build_object('agent_collects', x.ac, 'agent_on', case when x.ac then (select max(a.confirmed_on) from public.kl_agent_collections a where a.ff_shipment_id = p_ff and a.undone_at is null) end,
               'terms_missing', x.terms is null, 'credit_waiting', v_imp and exists (select 1 from public._rks_do_credits_waiting(p_ff)))
             || case when x.ac then '{"freight_missing": false}'::jsonb else '{}'::jsonb end
        from (select t.terms, coalesce(t.terms = case when v_imp then 'Prepaid' else 'Collect' end, false) ac from (select public._freight_terms(s.hbl_freight_terms) terms) t) x) end;$b$);

insert into public._functions_before (migration, signature, body) values (3680, '(done)', 'select 1');
notify pgrst, 'reload schema';
