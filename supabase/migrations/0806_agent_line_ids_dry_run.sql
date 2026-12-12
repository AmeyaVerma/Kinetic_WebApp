-- 0806 (M6 item 121) DRY RUN: which bookings would be linked to their agent and shipping line by id. READ ONLY, changes nothing.
-- Run this first and look at the list; 0807 is the change.
-- WRITTEN AND PROVED (0806_proof.sql), NOT APPLIED to live.
--
-- Bookings already carry id columns for both (agent_ref -> agents, line_id -> lines, since 0159) and the booking form fills them,
-- but older and imported bookings have only the name text (agent_name, line_name). This lists every RKS booking (not test, not
-- deleted) whose id is empty while the name text is filled, with the master it would match:
--   exact       the name (trimmed, any case) equals exactly one master's name, or the line's code
--   normalised  equal after dropping spaces, punctuation, "M/s", and company words (Pvt, Private, Ltd, Limited, LLP, LLC, Inc, Co,
--               Company, The), and exactly one master matches
--   several     more than one master matches: LEFT ALONE (listed so someone picks the right one)
--   none        no master matches: LEFT ALONE (listed so the master can be added or the text fixed)
-- Only exact and normalised are linked by 0807. The name text is never changed. A booking in a closed accounting period (the period
-- lock refuses any edit) is listed as left alone.
-- Masters: the same company's agents (not test) and lines.
with bk as (
  select s.id, s.ref, s.tenant_id, s.agent_ref, s.line_id, s.agent_name, s.line_name,
         (coalesce(s.lc_closed, false) and s.period_unlocked_at is null and public.period_is_closed(s.tenant_id, s.created_at::date)) as locked
    from public.ff_shipments s
   where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
),
want as (
  select b.id, b.ref, b.tenant_id, b.locked, 'agent'::text as field, b.agent_name as old_text from bk b where b.agent_ref is null and btrim(coalesce(b.agent_name, '')) <> ''
  union all
  select b.id, b.ref, b.tenant_id, b.locked, 'line', b.line_name from bk b where b.line_id is null and btrim(coalesce(b.line_name, '')) <> ''
),
masters as (
  select a.tenant_id, 'agent'::text as field, a.id, a.name, null::text as code from public.agents a where not coalesce(a.is_test, false)
  union all
  select l.tenant_id, 'line', l.id, l.name, l.code from public.lines l
),
keyed as (
  select m.*, lower(btrim(m.name)) as k_exact, lower(btrim(coalesce(m.code, ''))) as k_code,
         regexp_replace(regexp_replace(regexp_replace(lower(m.name), '^\s*m\s*/\s*s\.?\s*', ''), '\m(pvt|private|ltd|limited|llp|llc|inc|co|company|the)\M', ' ', 'g'), '[^a-z0-9]', '', 'g') as k_norm
    from masters m
),
w as (
  select x.*, lower(btrim(x.old_text)) as k_exact,
         regexp_replace(regexp_replace(regexp_replace(lower(x.old_text), '^\s*m\s*/\s*s\.?\s*', ''), '\m(pvt|private|ltd|limited|llp|llc|inc|co|company|the)\M', ' ', 'g'), '[^a-z0-9]', '', 'g') as k_norm
    from want x
),
m_exact as (
  select w.id, w.field, count(distinct k.id) as n, min(k.id::text)::uuid as mid
    from w join keyed k on k.tenant_id = w.tenant_id and k.field = w.field and (k.k_exact = w.k_exact or (k.k_code <> '' and k.k_code = w.k_exact))
   group by w.id, w.field
),
m_norm as (
  select w.id, w.field, count(distinct k.id) as n, min(k.id::text)::uuid as mid
    from w join keyed k on k.tenant_id = w.tenant_id and k.field = w.field and w.k_norm <> '' and k.k_norm = w.k_norm
   group by w.id, w.field
)
select w.ref as booking, w.field, w.old_text,
       case when e.n = 1 then e.mid when e.n is null and n.n = 1 then n.mid end as matched_id,
       (select k.name from keyed k where k.id = case when e.n = 1 then e.mid when e.n is null and n.n = 1 then n.mid end) as matched_name,
       case when e.n = 1 then 'exact' when e.n > 1 then 'several' when n.n = 1 then 'normalised' when n.n > 1 then 'several' else 'none' end as confidence,
       case when not (coalesce(e.n = 1, false) or (e.n is null and coalesce(n.n = 1, false))) then 'left alone'
            when w.locked then 'left alone: closed accounting period'
            else 'will link' end as action
  from w
  left join m_exact e on e.id = w.id and e.field = w.field
  left join m_norm n on n.id = w.id and n.field = w.field
 order by action desc, w.field, confidence, w.ref;

-- the totals
with bk as (select s.* from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false))
select 'bookings with an agent name but no agent id' as what, count(*) from bk where agent_ref is null and btrim(coalesce(agent_name, '')) <> ''
union all select 'bookings with a line name but no line id', count(*) from bk where line_id is null and btrim(coalesce(line_name, '')) <> '';
