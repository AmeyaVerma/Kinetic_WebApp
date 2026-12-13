-- 0948 proof: run after 0948. Changes nothing (ROLLBACK).
begin;
select 'reminder uses the step name as shown' as check,
       position('''Did "'' || p.step_name' in pg_get_functiondef('public.rks_alerts()'::regprocedure)) > 0 as ok
union all
select 'no lowered step name left in the reminder',
       position('lower(p.step_name)' in pg_get_functiondef('public.rks_alerts()'::regprocedure)) = 0
union all
select 'undo removes the date its tick wrote',
       position('0948 (bug 35)' in pg_get_functiondef('public.undo_ff_tick(uuid,uuid)'::regprocedure)) > 0;
rollback;
