-- 4017 (Siddharth, 28 Dec 2026): a job order is sent only for a booking whose final place (the FPOD, or the POD when no FPOD is filled) is Nhava Sheva; none for Hazira or Mundra.
-- RKS and Kinetic freight. Before, any import that stayed at its port of discharge needed one (3430). With neither place filled the step stays, as before.
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4017) then raise exception '4017 has already been run. Nothing was changed.'; end if; end $g$;
create function public._needs_job_order(p_fpod text, p_pod text) returns boolean language sql immutable set search_path to 'public' as $f$
  select coalesce(coalesce(nullif(btrim(p_fpod), ''), nullif(btrim(p_pod), '')) ~* '(nhava *sheva|jawaharlal nehru|\mjnpt\M|\minnsa)', true) $f$;
revoke all on function public._needs_job_order(text, text) from public, anon, authenticated;
do $x$ declare r text[]; d text; begin
  foreach r slice 1 in array array[
    ['public.ff_steps_raw(uuid)', 'public.feature_on(s.tenant_id, ''booking_small'') and public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)) -- 3430', 'public.feature_on(s.tenant_id, ''booking_small'') and not public._needs_job_order(s.fpod, s.destination)) -- 3430, 4017'],
    ['public._rks_mng_documents(uuid,date)', 'case when x.onward is null and not exists', 'case when public._needs_job_order(x.onward, x.pod) and not exists']] loop
    d := pg_get_functiondef(r[1]::regprocedure);
    if (length(d) - length(replace(d, r[2], ''))) / length(r[2]) <> 1 then raise exception '4017: % has changed', r[1]; end if;
    insert into public._functions_before (migration, signature, body) values (4017, r[1], d);
    execute replace(d, r[2], r[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4017, '(done)', 'select 1');
notify pgrst, 'reload schema';
