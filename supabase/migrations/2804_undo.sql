drop trigger if exists a2_guard_step_owner on public.ff_lifecycle_ticks;
drop trigger if exists a2_guard_step_owner on public.ff_step_dates;
drop function if exists public.guard_step_owner();
drop table if exists public.lifecycle_invoice_only;
