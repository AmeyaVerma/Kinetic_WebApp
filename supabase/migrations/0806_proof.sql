-- 0806 proof: the dry run changes nothing. Run from supabase/migrations as the owner (psql).
begin;
create temp table p0806_snap on commit drop as select s.id, s.agent_ref, s.line_id, s.agent_name, s.line_name from public.ff_shipments s;
\i 0806_agent_line_ids_dry_run.sql
do $$
declare bad bigint;
begin
  select count(*) into bad from public.ff_shipments s join p0806_snap p on p.id = s.id
   where (s.agent_ref, s.line_id, s.agent_name, s.line_name) is distinct from (p.agent_ref, p.line_id, p.agent_name, p.line_name);
  if bad > 0 then raise exception 'PROOF FAILED: the dry run changed % bookings', bad; end if;
  if (select count(*) from public.ff_shipments) <> (select count(*) from p0806_snap) then raise exception 'PROOF FAILED: row count changed'; end if;
end $$;
select 'checks passed' as result;
rollback;
