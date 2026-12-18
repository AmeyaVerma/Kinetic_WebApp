-- 1263 undo: removes exactly the Kinetic rows 1263 made (listed in public._copy_1263). RKS rows are not touched.
-- Run 1260_undo.sql FIRST (otherwise Kinetic is left with no lifecycle steps it can see).
-- Kinetic ticks made on a copied step are pointed back at the RKS step they were copied from, as before 1263.
do $u$
begin
  if to_regclass('public._copy_1263') is null then raise notice '1263 undo: nothing to undo.'; return; end if;
  update public.ff_lifecycle_ticks t set step_id = c.src_id
    from public._copy_1263 c where c.tbl = 'lifecycle_steps' and t.step_id = c.new_id;
  delete from public.rate_cards where id in (select new_id from public._copy_1263 where tbl = 'rate_cards');
  delete from public.fx_rates where id in (select new_id from public._copy_1263 where tbl = 'fx_rates');
  delete from public.lifecycle_steps where id in (select new_id from public._copy_1263 where tbl = 'lifecycle_steps');
  drop table public._copy_1263;
end $u$;
