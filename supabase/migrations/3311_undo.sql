drop trigger if exists zz_rks_credit_note_tell on public.invoices;
drop function if exists public.tg_rks_credit_note_tell();
do $x$ declare d text := pg_get_functiondef('public._rks_do_block_reason(uuid)'::regprocedure); begin
  d := replace(d, $a$ || case when public._rks_credit_holds(i.id) then ' (its credit note needs an Admin''s yes)' else '' end as ref$a$, ' as ref');
  execute replace(d, $a$ and not public._rks_credit_holds(i.id) as paid$a$, ' as paid');
end $x$;
drop function if exists public.rks_credit_notes_for_do(uuid);
drop function if exists public.rks_credit_note_say_yes(uuid, boolean);
drop function if exists public._rks_credit_holds(uuid);
drop function if exists public._rks_do_to_go(uuid);
drop function if exists public._rks_note_open(uuid);
-- the table keeps who said yes: public.rks_credit_note_yes is left in place
