-- 0803 (M6 items 41, 73, 80): TEU and agent-rate counts use the booked count x size when there are no container rows.
-- WRITTEN AND PROVED (0803_proof.sql), NOT APPLIED to live. Files only; a DEV runs them. No data is changed.
--
-- One rule, the same as the Reports volume rule (src/components/reports/ops/teu.ts teuOfBooking) and the list's container label:
--   boxes of a booking = its container rows, or its booked count (number_of_containers) when that is larger (rows not entered yet);
--   each container row WITH a type counts under that type; every other box counts under the booking's own size + type
--   ("40'HC"), or "Type not set" when the booking has no size either. A size is never guessed.
--   TEU: 20 ft = 1, 40 ft and 45 ft = 2 (ISO 6346 codes such as 22G1 / 45G1 / L5G1 are read too). "Type not set" adds no TEU.
--
-- New helpers (no money, named columns only, the caller's own rights):
--   rks_lead_int(text)                    leading whole number of a text ("3", "3 x 40'" -> 3), else 0
--   rks_teu_factor(text)                  1, 2 or 0 for one container type text
--   rks_own_type(size, type)              "40'" + "HC" -> "40'HC" (the list's own formatter, lib/containerLabel ownType)
--   rks_booking_box_types(p_ff)           (size_type, n, from_rows) per type for one booking, by the rule above
--   rks_booking_volumes(p_ids uuid[])     (ff_id, boxes, teu, n20, n40, unsized, from_rows) per booking; Home's TEU ring reads it
-- Changed functions (RKS only; Kinetic and other companies keep the old count of container rows):
--   agent_rates_context  the agent-rate types and quantities come from rks_booking_box_types; adds 'types_from'
--                        ('containers' or 'booked_count') so the screen can say where the quantities came from.
--   save_agent_rates     saved_qty per type from the same helper (was: count of container rows of that type, 0 with no rows).
--   rks_agent_list_stats containers this financial year = boxes by the rule above (was: container rows only).
-- agent_rates_context and save_agent_rates were patched by 0280 and 0310, so they are patched in place (one text match each,
-- refused if the text is not found exactly once), keeping every access gate.
-- Rollback: re-run 0268 (then 0280's and 0310's patches) for the two agent-rate functions, 0633 for rks_agent_list_stats, and
--   drop function public.rks_booking_volumes(uuid[]), public.rks_booking_box_types(uuid), public.rks_own_type(text, text),
--   public.rks_teu_factor(text), public.rks_lead_int(text).

create or replace function public.rks_lead_int(p text) returns int
language sql immutable set search_path = public as $$
  select coalesce(nullif(substring(coalesce(p, '') from '^\s*([0-9]{1,6})'), '')::int, 0)
$$;

create or replace function public.rks_teu_factor(p text) returns int
language sql immutable set search_path = public as $$
  select case
    when p is null or btrim(p) = '' then 0
    when upper(p) ~ '(^|[^0-9])20([^0-9]|$)' then 1
    when upper(p) ~ '(^|[^0-9])(40|45)([^0-9]|$)' then 2
    when upper(regexp_replace(p, '\s', '', 'g')) ~ '^2[0-9A-Z][A-Z][0-9A-Z]$' then 1
    when upper(regexp_replace(p, '\s', '', 'g')) ~ '^[4L][0-9A-Z][A-Z][0-9A-Z]$' then 2
    else 0 end
$$;

create or replace function public.rks_own_type(p_size text, p_type text) returns text
language sql immutable set search_path = public as $$
  select nullif(
    case when btrim(coalesce(p_size, '')) = '' then ''
         when btrim(p_size) ~ '[''′]' then btrim(p_size)
         else btrim(p_size) || '''' end
    || btrim(coalesce(p_type, '')), '')
$$;

create or replace function public.rks_booking_box_types(p_ff uuid)
returns table (size_type text, n int, from_rows boolean)
language sql stable set search_path = public as $$
  with b as (
    select s.id, public.rks_lead_int(s.number_of_containers::text) as booked,
           public.rks_own_type(s.size_of_container::text, s.container_type::text) as own
      from public.ff_shipments s where s.id = p_ff
  ),
  rows_typed as (
    select btrim(c.size_type) as t, count(*)::int as n
      from public.ff_containers c where c.ff_shipment_id = p_ff and btrim(coalesce(c.size_type, '')) <> ''
     group by btrim(c.size_type)
  ),
  tot as (
    select (select count(*)::int from public.ff_containers c where c.ff_shipment_id = p_ff) as all_rows,
           coalesce((select sum(r.n)::int from rows_typed r), 0) as typed
  ),
  rest as (
    select coalesce(b.own, 'Type not set') as t, greatest(greatest(tot.all_rows, b.booked) - tot.typed, 0) as n
      from b, tot
  ),
  parts as (
    select r.t, r.n, true as from_rows from rows_typed r
    union all
    select x.t, x.n, false from rest x where x.n > 0
  )
  select p.t, sum(p.n)::int, bool_and(p.from_rows) from parts p group by p.t order by p.t
$$;

create or replace function public.rks_booking_volumes(p_ids uuid[] default null)
returns table (ff_id uuid, boxes int, teu int, n20 int, n40 int, unsized int, from_rows boolean)
language sql stable set search_path = public as $$
  select s.id,
         coalesce(sum(x.n), 0)::int,
         coalesce(sum(x.n * public.rks_teu_factor(x.size_type)), 0)::int,
         coalesce(sum(x.n) filter (where public.rks_teu_factor(x.size_type) = 1), 0)::int,
         coalesce(sum(x.n) filter (where public.rks_teu_factor(x.size_type) = 2), 0)::int,
         coalesce(sum(x.n) filter (where public.rks_teu_factor(x.size_type) = 0), 0)::int,
         coalesce(bool_and(x.from_rows), false)
    from public.ff_shipments s
    left join lateral public.rks_booking_box_types(s.id) x on true
   where public._rks_ok() and s.tenant_id = public.auth_tenant_id() and s.deleted_at is null
     and (p_ids is null or s.id = any (p_ids))
   group by s.id
$$;

revoke all on function public.rks_booking_box_types(uuid) from public, anon;
revoke all on function public.rks_booking_volumes(uuid[]) from public, anon;
grant execute on function public.rks_lead_int(text), public.rks_teu_factor(text), public.rks_own_type(text, text) to authenticated;
grant execute on function public.rks_booking_box_types(uuid), public.rks_booking_volumes(uuid[]) to authenticated;

-- In-place patch helper (copy of 0280's _a3_patch), dropped at the end of this file.
create or replace function public._m6_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'M6 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

-- agent_rates_context: the types and quantities (RKS by the box rule; others unchanged), and where they came from.
select public._m6_patch('public.agent_rates_context(uuid)'::regprocedure,
  $o$from (select c.size_type t, count(*) n from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type is not null and c.size_type <> '' group by c.size_type) q;$o$,
  $n$from (select b.size_type t, b.n from public.rks_booking_box_types(p_ship) b where public.is_rks_tenant(v_t)
          union all
          select c.size_type t, count(*) n from public.ff_containers c where not public.is_rks_tenant(v_t) and c.ff_shipment_id = p_ship and c.size_type is not null and c.size_type <> '' group by c.size_type) q;$n$);
select public._m6_patch('public.agent_rates_context(uuid)'::regprocedure,
  $o$'types', v_types,$o$,
  $n$'types', v_types, 'types_from', case when public.is_rks_tenant(v_t) and not exists (select 1 from public.ff_containers c where c.ff_shipment_id = p_ship) and jsonb_array_length(v_types) > 0 then 'booked_count' else 'containers' end,$n$);

-- save_agent_rates: the saved quantity of each type by the same rule (RKS); others unchanged.
select public._m6_patch('public.save_agent_rates(uuid, jsonb, text)'::regprocedure,
  $o$select count(*) into v_qty from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type = v_type;$o$,
  $n$if public.is_rks_tenant(v_t) then
      select coalesce(sum(b.n), 0)::int into v_qty from public.rks_booking_box_types(p_ship) b where b.size_type = v_type;
    else
      select count(*) into v_qty from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type = v_type;
    end if;$n$);

drop function public._m6_patch(regprocedure, text, text);

-- rks_agent_list_stats (0633): containers this financial year by the box rule. Everything else as 0633.
create or replace function public.rks_agent_list_stats()
returns table (agent_id uuid, bookings_fy int, open_bookings int, containers_fy int, avg_transit_days numeric,
               main_contact text, main_contact_email text, kyc_on_file boolean, soa_balance numeric)
language sql stable set search_path = public as $$
  with fy as (select case when extract(month from (now() at time zone 'Asia/Kolkata')) >= 4 then make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int, 4, 1)
                          else make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int - 1, 4, 1) end as s),
  b as (
    select f.agent_ref as aid,
           count(*) filter (where (f.created_at at time zone 'Asia/Kolkata')::date >= (select s from fy))::int as fyn,
           count(*) filter (where not coalesce(f.lc_closed, false))::int as openn,
           coalesce(sum((select sum(x.n) from public.rks_booking_box_types(f.id) x)) filter (where (f.created_at at time zone 'Asia/Kolkata')::date >= (select s from fy)), 0)::int as cont,
           avg(nullif(extract(epoch from (f.eta - f.etd)), 0) / 86400.0) filter (where f.eta is not null and f.etd is not null and f.eta >= f.etd) as transit
      from public.ff_shipments f
     where public._rks_ok() and f.tenant_id = public.auth_tenant_id() and f.agent_ref is not null and f.deleted_at is null and not f.is_test and f.parent_id is null
     group by f.agent_ref)
  select a.id, coalesce(b.fyn, 0), coalesce(b.openn, 0), coalesce(b.cont, 0), round(b.transit::numeric, 1),
         (select c.name from public.agent_contacts c where c.agent_id = a.id order by c.is_primary desc, c.created_at limit 1),
         (select c.email from public.agent_contacts c where c.agent_id = a.id order by c.is_primary desc, c.created_at limit 1),
         exists (select 1 from public.agent_documents d where d.agent_id = a.id and d.doc_type ilike '%kyc%'),
         case when public.auth_role() = 'admin' then (select coalesce(sum(m.net_payable), 0) from public.soa_months m where m.agent_id = a.id and m.status <> 'Completed') else null end
    from public.agents a left join b on b.aid = a.id
   where a.tenant_id = public.auth_tenant_id() and public._rks_ok();
$$;
