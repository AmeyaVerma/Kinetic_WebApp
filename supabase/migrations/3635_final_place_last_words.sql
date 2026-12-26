-- A second run stops here and changes nothing; 3635_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3635 and signature = '(done)') then raise exception '3635 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3635 (A10: Y19): the last place in the database that calls every final place an ICD. It is a note inside _rks_mng_documents: what people read already names the place itself.
-- The rule stays: a booking that goes on after its port of discharge, to an ICD or to a port such as Hazira, needs no job order.
-- The screens know an ICD by its name (src/lib/finalPlace.ts). This file also says which names of the ICD list, used on open bookings, that would miss. It changes nothing for them.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap(3635, 'public._rks_mng_documents(uuid,date)', '-- an ICD booking needs no job order', '-- a booking that goes on to another place (an ICD, or a port such as Hazira) needs no job order');
do $n$ declare v text; begin
  select string_agg(distinct i.name, ', ') into v from public.icds i join public.ff_shipments s on s.tenant_id = i.tenant_id and s.deleted_at is null
   and (upper(btrim(s.fpod)) = upper(btrim(i.name)) or (nullif(btrim(i.code), '') is not null and upper(btrim(s.fpod)) = upper(btrim(i.code))))
   where s.fpod !~* '\micd\M|\minland\M|\mdry\s*port\M|\mconcor\M';
  raise notice 'ICD list: %', coalesce('these are ICDs, but their name does not say so, and the screens call them a final place: ' || v, 'every ICD used on a booking says ICD in its name');
end $n$;

insert into public._functions_before (migration, signature, body) values (3635, '(done)', 'select 1');
notify pgrst, 'reload schema';
