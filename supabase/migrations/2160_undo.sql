-- Undo 2160: the DO released to CHA step no longer checks payment.
begin;
drop trigger if exists aa_do_payment_guard on public.ff_lifecycle_ticks;
drop function if exists public.ff_do_payment_guard();
drop function if exists public.rks_do_release_block(uuid);
drop function if exists public._rks_do_block_reason(uuid);
commit;
