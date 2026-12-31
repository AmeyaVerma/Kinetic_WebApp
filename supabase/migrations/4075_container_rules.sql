-- 4075 (kr/147, siddharth, 30 and 31 Dec 2026). Kinetic NVOCC only.
-- "unless containers are empty returned for another booking, they cannot be reused" (A4): allocating, picking up and typing a number were refused already.
--    Two ways around it close here: a container on an open import could be moved to another import, and its status could be set free by hand without an empty return.
-- A CRO for more containers than booked (A14): refused for staff; an Admin issues it with a reason that is kept on the CRO. All live CROs of the booking count together.
-- A repair entered by mistake can be removed with a reason (A23). What it was is kept; its number is not used again. A settled one only by an Admin; one on an invoice not at all.
-- After 4073. Undo: 4075_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4075) then raise exception '4075 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4073) then raise exception 'Run 4073 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4075: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4075, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

-- 1. reuse only after the empty return
select pg_temp.swap('public.kl_attach_import_box(uuid,text)', 'v_id uuid;
begin', 'v_id uuid; v_other text;
begin');
select pg_temp.swap('public.kl_attach_import_box(uuid,text)', '  update public.booking_containers set released_at = now(), release_reason = ''handed_to_import''', '  -- 4075: on an open import it stays until it is back empty; a number taken off that booking again is free
  select o.booking_ref into v_other from public.booking_containers x join public.bookings o on o.id = x.booking_id
   where x.container_id = c.id and x.released_at is null and o.id <> b.id and o.direction = ''Import'' and not coalesce(o.cancelled, false) and not coalesce(o.voided, false)
     and c.container_no = any (select upper(n) from unnest(o.container_nos) n) limit 1;
  if v_other is not null then
    raise exception ''% is still on %. It can go on another booking once it is back empty.'', c.container_no, v_other using errcode = ''check_violation'';
  end if;
  update public.booking_containers set released_at = now(), release_reason = ''handed_to_import''');

create function public.guard_box_status_by_hand() returns trigger language plpgsql set search_path = '' as $f$
begin
  -- the moves and the booking's own dates set the status through functions of the database owner; only a change by hand runs as the person
  if current_user = 'authenticated' and public.kl_tenant(new.tenant_id)
     and coalesce(old.fleet_status, '') in ('empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out') and new.fleet_status is distinct from old.fleet_status then
    raise exception '% is not back empty yet. Record its empty return first; the status then changes by itself.', new.container_no using errcode = 'check_violation';
  end if;
  return new;
end $f$;
create trigger guard_box_status_by_hand before update of fleet_status on public.containers for each row execute function public.guard_box_status_by_hand();

-- 2. a CRO above the booking
alter table public.cro_documents add column over_reason text;
insert into public._functions_before (migration, signature, body)
select 4075, 'public.kl_issue_cro(uuid,text,integer,uuid,date,text,integer)', pg_get_functiondef('public.kl_issue_cro(uuid,text,integer,uuid,date,text,integer)'::regprocedure);
do $r$
declare d text := pg_get_functiondef('public.kl_issue_cro(uuid,text,integer,uuid,date,text,integer)'::regprocedure); k text[]; i int;
begin
  k := array[
    'p_free_days integer DEFAULT NULL::integer)', 'p_free_days integer DEFAULT NULL::integer, p_over_reason text DEFAULT NULL::text)',
    'v_id uuid; v_no text;', 'v_id uuid; v_no text; v_booked int; v_out int;',
    '  select coalesce(max(z.version), 0) + 1 into v_ver', '  -- 4075: all live CROs of the booking together, the one this replaces left out
  v_booked := coalesce(nullif(b.container_qty, 0), nullif(substring(coalesce(b.number_of_containers, '''') from ''\d+''), '''')::int, 0);
  select coalesce(sum(z.qty), 0) into v_out from public.cro_documents z where z.booking_id = b.id and z.status = ''Issued'' and z.voided_at is null
     and not (z.size_group = upper(p_size_group) and z.depot_id is not distinct from p_depot);
  if v_booked > 0 and v_out + p_qty > v_booked then
    if not public.is_admin() then
      raise exception ''The booking is for % and the CROs would release %. Change the number on the booking first, or ask an Admin.'', v_booked, v_out + p_qty using errcode = ''restrict_violation'';
    elsif length(btrim(coalesce(p_over_reason, ''''))) < 5 then
      raise exception ''The booking is for % and the CROs would release %. Type why, then issue it.'', v_booked, v_out + p_qty using errcode = ''restrict_violation'';
    end if;
  else p_over_reason := null; end if;
  select coalesce(max(z.version), 0) + 1 into v_ver',
    'released_to, free_days, version, issued_by)', 'released_to, free_days, version, issued_by, over_reason)',
    'p_free_days, v_ver, auth.uid())', 'p_free_days, v_ver, auth.uid(), nullif(btrim(p_over_reason), ''''))'];
  for i in 1 .. array_length(k, 1) / 2 loop
    if (length(d) - length(replace(d, k[2 * i - 1], ''))) / length(k[2 * i - 1]) <> 1 then raise exception '4075: kl_issue_cro has changed near: %. Nothing was changed.', left(k[2 * i - 1], 70); end if;
    d := replace(d, k[2 * i - 1], k[2 * i]);
  end loop;
  drop function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer);
  execute d;
end $r$;
revoke all on function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer, text) from public, anon;
grant execute on function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer, text) to authenticated, service_role;

-- 3. a repair entered by mistake
create table public.kl_mnr_removed (
  id uuid primary key, -- the repair's own
  tenant_id uuid not null references public.tenants(id),
  job_no text not null, container_no text not null, damage text, reason text not null,
  removed_by uuid, removed_by_name text, removed_at timestamptz not null default now(),
  was jsonb not null -- the repair, its lines and their amounts
);
create index kl_mnr_removed_tenant on public.kl_mnr_removed (tenant_id);
alter table public.kl_mnr_removed enable row level security;
revoke all on public.kl_mnr_removed from public, anon, authenticated; -- read and written by the functions below only

create function public.kl_mnr_remove(p_estimate uuid, p_reason text) returns text language plpgsql security definer set search_path = '' as $f$
declare e public.mnr_estimates%rowtype; c public.containers%rowtype; v public.container_events%rowtype; v_inv text;
begin
  if not public.can_write_mnr() or public._portal_fenced() then raise exception 'You do not have access to M&R.' using errcode = 'insufficient_privilege'; end if;
  select * into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'That repair does not exist.' using errcode = 'no_data_found'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Type why this repair is removed.' using errcode = 'check_violation'; end if;
  if e.stage in ('to_recover', 'closed', 'rejected') and not public.is_admin() then raise exception 'This repair is settled. Only an Admin removes it.' using errcode = 'insufficient_privilege'; end if;
  if e.recovery_invoice_id is not null then
    select coalesce(erp_ref, invoice_no, 'an invoice') into v_inv from public.invoices where id = e.recovery_invoice_id;
    raise exception 'This repair is on %. Take it off that invoice first.', v_inv using errcode = 'restrict_violation';
  end if;
  select * into c from public.containers where id = e.container_id for update;
  insert into public.kl_mnr_removed (id, tenant_id, job_no, container_no, damage, reason, removed_by, removed_by_name, was)
  values (e.id, e.tenant_id, e.job_no, c.container_no, e.damage, btrim(p_reason), auth.uid(), public.kl_mnr_me(),
          jsonb_build_object('repair', to_jsonb(e), 'lines', (select jsonb_agg(to_jsonb(l) || jsonb_build_object('amount', k.amount, 'currency', k.currency) order by l.line_no)
             from public.mnr_estimate_lines l left join public.mnr_estimate_line_costs k on k.line_id = l.id where l.estimate_id = e.id)));
  update public.mnr_estimates set approval_id = null where id = e.id;
  update public.approvals set status = 'Rejected', decided_by = public.kl_mnr_me(), decided_at = now(), reject_reason = 'Repair removed: ' || btrim(p_reason) where id = e.approval_id and status = 'Pending';
  delete from public.mnr_estimates where id = e.id;
  -- opening the repair marked the container damaged: with no move after it, that mark goes too
  select * into v from public.container_events where container_id = e.container_id and cancelled_at is null order by event_at desc, created_at desc limit 1;
  if v.event = 'survey_damaged' and v.note = 'M&R job opened' and v.created_at = e.created_at and c.fleet_status = 'damaged' then
    update public.container_events set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'Repair ' || e.job_no || ' removed: ' || btrim(p_reason) where id = v.id;
    update public.containers set fleet_status = v.from_status, status = public.kl_legacy_status(v.from_status, status), updated_at = now(),
           last_event_at = (select max(event_at) from public.container_events where container_id = e.container_id and cancelled_at is null) where id = c.id;
    return 'back';
  end if;
  return case when c.fleet_status = 'damaged' then 'damaged' else 'as_is' end;
end $f$;
create function public.kl_mnr_removed_list() returns jsonb language sql stable security definer set search_path = '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'job', r.job_no, 'box', r.container_no, 'damage', r.damage, 'reason', r.reason, 'by', r.removed_by_name, 'at', r.removed_at) order by r.removed_at desc), '[]')
    from public.kl_mnr_removed r where r.tenant_id = public.auth_tenant_id() and public.kl_tenant(r.tenant_id) and public.can_read_mnr() and not public._portal_fenced() $f$;
-- a removed repair's number is not used again
select pg_temp.swap('public.kl_mnr_open(uuid,text,uuid,text,text,timestamp with time zone,text,uuid,text)', 'from public.mnr_estimates where tenant_id = v_ten and job_no ~ ''^MR-[0-9]+$'';',
  'from (select m.job_no from public.mnr_estimates m where m.tenant_id = v_ten union all select r.job_no from public.kl_mnr_removed r where r.tenant_id = v_ten) j where job_no ~ ''^MR-[0-9]+$'';');

revoke all on function public.guard_box_status_by_hand(), public.kl_mnr_remove(uuid, text), public.kl_mnr_removed_list() from public, anon, authenticated;
grant execute on function public.kl_mnr_remove(uuid, text), public.kl_mnr_removed_list() to authenticated;
insert into public._functions_before (migration, signature, body) values (4075, '(done)', 'select 1');
notify pgrst, 'reload schema';
