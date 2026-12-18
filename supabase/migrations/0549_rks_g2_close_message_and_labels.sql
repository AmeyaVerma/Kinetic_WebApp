-- 0549 (RKS audit G2): B10 the close message names the real last step, and the Odex step label is renamed. WRITTEN AND PROVED, NOT APPLIED to live.
do $m$
declare d text;
begin
  d := pg_get_functiondef('public.booking_close_blockers(uuid)'::regprocedure);
  d := replace(d, $a$the lifecycle''s last step ("job closed") is not ticked$a$, $b$the last lifecycle step "Close shipment" is not ticked$b$);
  if d = pg_get_functiondef('public.booking_close_blockers(uuid)'::regprocedure) then raise exception 'close message text not found'; end if;
  execute d;
end $m$;
update public.lifecycle_steps set name = 'DO order raised on the line''s portal' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and name = 'DO order raised on Odex';
update public.ff_lifecycle_ticks set step_name = 'DO order raised on the line''s portal' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and step_name = 'DO order raised on Odex';
