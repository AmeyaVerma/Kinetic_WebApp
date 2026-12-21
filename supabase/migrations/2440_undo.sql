-- Undo 2440 (run 2441_undo first if 2441 ran: 2441 uses this helper): puts back the ten functions exactly as they were before 2440 ran (from _kl_2440_backup), then removes the helper.
-- Receipt numbers already given to Kinetic (KLR...) stay on their invoices.
begin;
do $$
declare r record; n int := 0;
begin
  if to_regclass('public._kl_2440_backup') is null then raise exception '2440 undo: no backup table, so 2440 never ran'; end if;
  for r in select fn, def from public._kl_2440_backup loop
    execute r.def; n := n + 1;
  end loop;
  if n <> 10 then raise exception '2440 undo: expected 10 saved functions, found %', n; end if;
end $$;
drop function if exists public._rks_pay_rules(uuid);
drop table public._kl_2440_backup;
commit;
