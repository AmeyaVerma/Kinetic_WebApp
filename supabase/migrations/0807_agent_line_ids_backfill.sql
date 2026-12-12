-- 0807 (M6 item 121) THE CHANGE: link bookings to their agent and shipping line by id, not by the name text.
-- Run 0806 (the dry-run list) first and look at it. WRITTEN AND PROVED (0807_proof.sql), NOT APPLIED to live.
--
-- 1. The id columns: ff_shipments.agent_ref (-> agents) and line_id (-> lines) already exist (0159); "add column if not exists"
--    keeps this file safe to run anywhere, and two indexes make lookups by id quick.
-- 2. rks_name_key(text): the name with spaces, punctuation, "M/s" and company words (Pvt, Private, Ltd, Limited, LLP, LLC, Inc, Co,
--    Company, The) taken out, lower case. rks_agent_line_matches(): the same list as 0806 (one row per booking and field).
-- 3. The backfill: sets agent_ref / line_id ONLY where the id is empty and exactly one master of the same company matches
--    (exact name, a line's code, or the normalised name). Several matches or none: left alone (0806 lists them). Bookings in a
--    closed accounting period are left alone. The name text is never changed. Test and deleted bookings are not touched.
-- 4. From now on: trigger zz_m6_link_agent_line fills an empty agent_ref / line_id the same way when an RKS booking is saved with a
--    name typed and no id picked (it never overwrites an id that is set).
-- Rollback (ids only): the dry-run list shows the rows linked; update public.ff_shipments set agent_ref = null / line_id = null for
--   those ids. drop trigger zz_m6_link_agent_line on public.ff_shipments; drop function public.ff_m6_link_agent_line();
--   drop function public.rks_agent_line_matches(); drop function public.rks_name_key(text).

alter table public.ff_shipments add column if not exists agent_ref uuid references public.agents(id);
alter table public.ff_shipments add column if not exists line_id uuid references public.lines(id);
create index if not exists ff_shipments_agent_ref_idx on public.ff_shipments (agent_ref) where agent_ref is not null;
create index if not exists ff_shipments_line_id_idx on public.ff_shipments (line_id) where line_id is not null;

create or replace function public.rks_name_key(p text) returns text
language sql immutable set search_path = public as $$
  select regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p, '')), '^\s*m\s*/\s*s\.?\s*', ''),
         '\m(pvt|private|ltd|limited|llp|llc|inc|co|company|the)\M', ' ', 'g'), '[^a-z0-9]', '', 'g')
$$;

-- one master id for a name, or null when none or several match (exact name / line code first, then the normalised name)
create or replace function public._m6_match_master(p_tenant uuid, p_field text, p_text text) returns table (mid uuid, confidence text)
language sql stable set search_path = public as $$
  with m as (
    select a.id, a.name, null::text as code from public.agents a where p_field = 'agent' and a.tenant_id = p_tenant and not coalesce(a.is_test, false)
    union all
    select l.id, l.name, l.code from public.lines l where p_field = 'line' and l.tenant_id = p_tenant
  ),
  e as (select count(distinct m.id) n, min(m.id::text)::uuid id from m
         where lower(btrim(m.name)) = lower(btrim(p_text)) or (btrim(coalesce(m.code, '')) <> '' and lower(btrim(m.code)) = lower(btrim(p_text)))),
  k as (select count(distinct m.id) n, min(m.id::text)::uuid id from m
         where public.rks_name_key(p_text) <> '' and public.rks_name_key(m.name) = public.rks_name_key(p_text))
  select case when e.n = 1 then e.id when e.n = 0 and k.n = 1 then k.id end,
         case when e.n = 1 then 'exact' when e.n > 1 then 'several' when k.n = 1 then 'normalised' when k.n > 1 then 'several' else 'none' end
    from e, k
$$;

create or replace function public.rks_agent_line_matches()
returns table (ff_id uuid, ref text, field text, old_text text, matched_id uuid, confidence text, locked boolean)
language sql stable set search_path = public as $$
  with bk as (
    select s.id, s.ref, s.tenant_id, s.agent_ref, s.line_id, s.agent_name, s.line_name,
           (coalesce(s.lc_closed, false) and s.period_unlocked_at is null and public.period_is_closed(s.tenant_id, s.created_at::date)) as locked
      from public.ff_shipments s
     where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
  ),
  w as (
    select b.id, b.ref, b.tenant_id, b.locked, 'agent'::text as field, b.agent_name as old_text from bk b where b.agent_ref is null and btrim(coalesce(b.agent_name, '')) <> ''
    union all
    select b.id, b.ref, b.tenant_id, b.locked, 'line', b.line_name from bk b where b.line_id is null and btrim(coalesce(b.line_name, '')) <> ''
  )
  select w.id, w.ref, w.field, w.old_text, m.mid, m.confidence, w.locked
    from w cross join lateral public._m6_match_master(w.tenant_id, w.field, w.old_text) m
$$;
revoke all on function public.rks_agent_line_matches() from public, anon, authenticated;
revoke all on function public._m6_match_master(uuid, text, text) from public, anon, authenticated;
grant execute on function public.rks_name_key(text) to authenticated;

-- the backfill (owner rights; the edit guards let an owner run through, the period lock is respected by leaving locked rows out)
update public.ff_shipments s set agent_ref = m.matched_id
  from public.rks_agent_line_matches() m
 where m.ff_id = s.id and m.field = 'agent' and m.matched_id is not null and not m.locked and s.agent_ref is null;
update public.ff_shipments s set line_id = m.matched_id
  from public.rks_agent_line_matches() m
 where m.ff_id = s.id and m.field = 'line' and m.matched_id is not null and not m.locked and s.line_id is null;

-- from now on: a typed name with no id picked gets the id when exactly one master matches (RKS only; never overwrites an id)
create or replace function public.ff_m6_link_agent_line() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if new.agent_ref is null and btrim(coalesce(new.agent_name, '')) <> ''
     and (tg_op = 'INSERT' or new.agent_name is distinct from old.agent_name) then
    select m.mid into new.agent_ref from public._m6_match_master(new.tenant_id, 'agent', new.agent_name) m;
  end if;
  if new.line_id is null and btrim(coalesce(new.line_name, '')) <> ''
     and (tg_op = 'INSERT' or new.line_name is distinct from old.line_name) then
    select m.mid into new.line_id from public._m6_match_master(new.tenant_id, 'line', new.line_name) m;
  end if;
  return new;
end $$;
drop trigger if exists zz_m6_link_agent_line on public.ff_shipments;
create trigger zz_m6_link_agent_line before insert or update of agent_name, line_name on public.ff_shipments
  for each row execute function public.ff_m6_link_agent_line();
