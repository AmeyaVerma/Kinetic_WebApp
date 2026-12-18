-- 0807 proof: run from supabase/migrations as the owner (psql). Applies 0807 in a transaction, checks, rolls back. Nothing is kept.
begin;
create temp table p0807_before on commit drop as
select s.id, s.ref, s.tenant_id, s.agent_ref, s.line_id, s.agent_name, s.line_name, s.is_test, s.deleted_at,
       (coalesce(s.lc_closed, false) and s.period_unlocked_at is null and public.period_is_closed(s.tenant_id, s.created_at::date)) as locked
  from public.ff_shipments s;
select 'before' as at,
       count(*) filter (where agent_ref is null and btrim(coalesce(agent_name, '')) <> '' and public.is_rks_tenant(tenant_id) and deleted_at is null and not coalesce(is_test, false)) as agent_name_no_id,
       count(*) filter (where line_id is null and btrim(coalesce(line_name, '')) <> '' and public.is_rks_tenant(tenant_id) and deleted_at is null and not coalesce(is_test, false)) as line_name_no_id
  from p0807_before;

\i 0807_agent_line_ids_backfill.sql

select 'after' as at,
       count(*) filter (where s.agent_ref is null and btrim(coalesce(s.agent_name, '')) <> '' and public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)) as agent_name_no_id,
       count(*) filter (where s.line_id is null and btrim(coalesce(s.line_name, '')) <> '' and public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)) as line_name_no_id
  from public.ff_shipments s;

do $$
declare bad bigint; v_id uuid; v_t uuid; v_name text;
begin
  -- nothing that had an id changed; names never changed; test, deleted, other companies and locked bookings untouched
  select count(*) into bad from public.ff_shipments s join p0807_before b on b.id = s.id
   where (b.agent_ref is not null and s.agent_ref is distinct from b.agent_ref) or (b.line_id is not null and s.line_id is distinct from b.line_id)
      or s.agent_name is distinct from b.agent_name or s.line_name is distinct from b.line_name;
  if bad > 0 then raise exception 'PROOF FAILED: % bookings had an id or a name changed', bad; end if;
  select count(*) into bad from public.ff_shipments s join p0807_before b on b.id = s.id
   where (b.is_test or b.deleted_at is not null or not public.is_rks_tenant(b.tenant_id) or b.locked)
     and (s.agent_ref, s.line_id) is distinct from (b.agent_ref, b.line_id);
  if bad > 0 then raise exception 'PROOF FAILED: % test/deleted/other-company/locked bookings changed', bad; end if;
  -- every new link points at a master of the same company whose name (or code) matches
  select count(*) into bad from public.ff_shipments s join p0807_before b on b.id = s.id
    left join public.agents a on a.id = s.agent_ref
   where b.agent_ref is null and s.agent_ref is not null
     and (a.tenant_id is distinct from s.tenant_id or (lower(btrim(a.name)) <> lower(btrim(s.agent_name)) and public.rks_name_key(a.name) <> public.rks_name_key(s.agent_name)));
  if bad > 0 then raise exception 'PROOF FAILED: % agent links do not match', bad; end if;
  select count(*) into bad from public.ff_shipments s join p0807_before b on b.id = s.id
    left join public.lines l on l.id = s.line_id
   where b.line_id is null and s.line_id is not null
     and (l.tenant_id is distinct from s.tenant_id or (lower(btrim(l.name)) <> lower(btrim(s.line_name)) and lower(btrim(coalesce(l.code, ''))) <> lower(btrim(s.line_name))
          and public.rks_name_key(l.name) <> public.rks_name_key(s.line_name)));
  if bad > 0 then raise exception 'PROOF FAILED: % line links do not match', bad; end if;
  -- what is left unlinked is exactly the "several" / "none" / locked rows
  select count(*) into bad from public.rks_agent_line_matches() m where m.matched_id is not null and not m.locked;
  if bad > 0 then raise exception 'PROOF FAILED: % matchable rows still unlinked', bad; end if;
  -- the trigger: a new name typed with no id picked gets linked; an id already set is kept
  select s.id, s.tenant_id into v_id, v_t from public.ff_shipments s join p0807_before b on b.id = s.id
   where public.is_rks_tenant(s.tenant_id) and not b.locked and b.deleted_at is null and not coalesce(b.is_test, false) limit 1;
  select a.name into v_name from public.agents a where a.tenant_id = v_t and not coalesce(a.is_test, false)
     and (select count(*) from public.agents a2 where a2.tenant_id = v_t and lower(btrim(a2.name)) = lower(btrim(a.name))) = 1 limit 1;
  if v_id is not null and v_name is not null then
    perform set_config('app.key_change', '1', true);
    update public.ff_shipments set agent_ref = null, agent_name = upper(v_name) where id = v_id;
    if (select agent_ref from public.ff_shipments where id = v_id) is null then raise exception 'PROOF FAILED: trigger did not link a typed agent name'; end if;
  else
    raise notice 'no booking/agent to try the trigger on; trigger check skipped';
  end if;
end $$;
select 'checks passed' as result;
rollback;
