drop trigger if exists zz_rks_credit_note_tell on public.invoices;
drop function if exists public.tg_rks_credit_note_tell();
drop function if exists public.rks_credit_notes_for_do(uuid);
drop function if exists public.rks_credit_note_say_yes(uuid, boolean);
drop function if exists public._rks_credit_holds(uuid);
drop function if exists public._rks_do_to_go(uuid);
drop function if exists public._rks_note_open(uuid);
-- the table keeps who said yes: public.rks_credit_note_yes is left in place
