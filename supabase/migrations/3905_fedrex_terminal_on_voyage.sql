-- A second run stops here and changes nothing; 3905_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3905 and signature = '(done)') then raise exception '3905 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3905 (Sandesh's list, Dec 2026: "Remove Voyage, and update directly Vessel and update ETA, IGM, Birthing, Terminal in Vessel and voyage"): the terminal is kept on the vessel and voyage, as ETA, ETB and
-- IGM are since 2620, and goes both ways between it and its open job orders. On the job order it stays in port_of_discharge. "Nhava Sheva" alone is the port, not a terminal, and never goes to the voyage.
insert into public._functions_before (migration, signature, body)
select 3905, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.cfs_jo_master_fill()', 'public.cfs_master_to_jobs()', 'public.cfs_jo_to_voyage()']) x on conflict do nothing;
alter table public.cfs_voyages add column if not exists terminal text;

do $x$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_jo_master_fill()', $a$vo.igm_date, vo.vessel_id into v$a$, $b$vo.igm_date, vo.vessel_id, vo.terminal into v$b$],
    array['public.cfs_jo_master_fill()', $a$      new.igm_date := coalesce(new.igm_date, v.igm_date);$a$, $b$      new.igm_date := coalesce(new.igm_date, v.igm_date);
      new.port_of_discharge := coalesce(nullif(btrim(new.port_of_discharge), ''), v.terminal);$b$],
    array['public.cfs_master_to_jobs()', $a$(new.voyage, new.eta, new.etb, new.igm_no, new.igm_date, new.vessel_id) is not distinct from (old.voyage, old.eta, old.etb, old.igm_no, old.igm_date, old.vessel_id)$a$,
      $b$(new.voyage, new.eta, new.etb, new.igm_no, new.igm_date, new.vessel_id, new.terminal) is not distinct from (old.voyage, old.eta, old.etb, old.igm_no, old.igm_date, old.vessel_id, old.terminal)$b$],
    array['public.cfs_master_to_jobs()', $a$igm_date = coalesce(new.igm_date, igm_date), vessel_id = new.vessel_id,$a$, $b$igm_date = coalesce(new.igm_date, igm_date), port_of_discharge = coalesce(new.terminal, port_of_discharge), vessel_id = new.vessel_id,$b$],
    array['public.cfs_jo_to_voyage()', $a$begin
$a$, $b$declare term text := case when btrim(new.port_of_discharge) !~* '^(nhava ?sheva|jnpt|innsa1?)?$' then btrim(new.port_of_discharge) end;
begin
$b$],
    array['public.cfs_jo_to_voyage()', $a$(new.eta, new.etb, new.igm_no, new.igm_date, new.voyage_id) is not distinct from (old.eta, old.etb, old.igm_no, old.igm_date, old.voyage_id)$a$,
      $b$(new.eta, new.etb, new.igm_no, new.igm_date, new.voyage_id, new.port_of_discharge) is not distinct from (old.eta, old.etb, old.igm_no, old.igm_date, old.voyage_id, old.port_of_discharge)$b$],
    array['public.cfs_jo_to_voyage()', $a$set eta = coalesce(new.eta, eta),$a$, $b$set terminal = coalesce(term, terminal), eta = coalesce(new.eta, eta),$b$],
    array['public.cfs_jo_to_voyage()', $a$and (eta, etb, igm_no, igm_date) is distinct from (coalesce(new.eta, eta),$a$, $b$and (terminal, eta, etb, igm_no, igm_date) is distinct from (coalesce(term, terminal), coalesce(new.eta, eta),$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3905: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (3905, '(done)', 'select 1');
notify pgrst, 'reload schema';
