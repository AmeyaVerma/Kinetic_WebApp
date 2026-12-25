-- 1430 (Kinetic only, 18 Dec; APPLIED 19 Dec 2026 ~7:05 AM IST, proof 10/10): the Kinetic NVOCC booking page gets the RKS lifecycle planned dates and reminders, and a Comments tab.
--
-- 1) kl_step_plans: one planned date per lifecycle step of a Kinetic NVOCC booking (public.bookings). RKS keeps its planned dates in
--    ff_step_dates, which belongs to ff_shipments, so an NVOCC booking cannot use that table; this is the same idea for bookings.
--    A planned date may be in the future. The step's own tick (booking_milestones, lc_ keys) and box dates (container_activity_marks)
--    are not touched: a step that ticks itself from box moves still does.
--    Rates set, Agent SOA and Close are Admin only, here too (the write policy refuses anyone else).
-- 2) rks_alerts(): the RKS bell reminder (kind step_confirm, the same "Lifecycle step to confirm" setting) now also covers these plans:
--    "Coming up: <step> on <date>" every day before the planned date, and "Did "<step>" get completed?" every day from it, for 30 days,
--    until the step is done. Only for people who can read NVOCC bookings; Admin-only steps remind an Admin only. Closed, cancelled,
--    held and test bookings do not remind. Rewrites the live function text the same way 0522 and 0626 did; stops if the text is not as expected.
-- 3) Comments on an NVOCC booking: record_comments takes table_name 'bookings'; add_record_comment accepts it (link /nvocc/<id>);
--    kl_booking_comments(p_booking) reads the thread with each author's role, like rks_booking_comments does for ff_shipments.
--
-- RKS and Fedrex are not changed: nothing here reads or writes ff_shipments, and the new alert branch only reads kl_step_plans,
-- which only the Kinetic NVOCC booking page writes.
-- Undo: 1430_undo.sql.
begin;

-- 1) planned dates
create table if not exists public.kl_step_plans (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default public.auth_tenant_id() references public.tenants(id),
  booking_id  uuid not null references public.bookings(id) on delete cascade,
  step_key    text not null,
  step_name   text not null,
  box_step    boolean not null default false,
  planned_on  date not null,
  set_by_name text,
  updated_at  timestamptz not null default now(),
  unique (booking_id, step_key)
);
create index if not exists kl_step_plans_tenant_idx on public.kl_step_plans (tenant_id, planned_on);
alter table public.kl_step_plans enable row level security;

drop policy if exists "kl step plans read" on public.kl_step_plans;
create policy "kl step plans read" on public.kl_step_plans for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.can_read_nvocc());

drop policy if exists "kl step plans write" on public.kl_step_plans;
create policy "kl step plans write" on public.kl_step_plans for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.can_write_nvocc()
         and (step_key not in ('lc_rates_set', 'lc_agent_soa', 'lc_close') or (select public.auth_role()) = 'admin'))
  with check (tenant_id = (select public.auth_tenant_id()) and public.can_write_nvocc()
         and (step_key not in ('lc_rates_set', 'lc_agent_soa', 'lc_close') or (select public.auth_role()) = 'admin')
         and exists (select 1 from public.bookings b where b.id = booking_id and b.tenant_id = (select public.auth_tenant_id())));

drop trigger if exists kl_step_plans_audit on public.kl_step_plans;
create trigger kl_step_plans_audit after insert or update or delete on public.kl_step_plans
  for each row execute function public.audit_row_change();

-- A box step is done when every box on the booking (allocated and not released, or typed in the container list) has its date.
create or replace function public._kl_box_step_done(p_booking uuid, p_key text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  with boxes as (
    select upper(trim(c.container_no)) as no
      from public.booking_containers bc join public.containers c on c.id = bc.container_id
     where bc.booking_id = p_booking and bc.released_at is null
    union
    select upper(trim(x ->> 'containerNo'))
      from public.bookings b cross join lateral jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]'::jsonb end) x
     where b.id = p_booking and coalesce(trim(x ->> 'containerNo'), '') not in ('', '—')
  )
  select count(*) > 0 and coalesce(bool_and(exists (
           select 1 from public.container_activity_marks m
            where m.booking_id = p_booking and m.key = p_key and upper(trim(m.container_no)) = boxes.no and m.completed_at is not null)), false)
    from boxes
$$;
revoke all on function public._kl_box_step_done(uuid, text) from public, anon, authenticated;
-- Only rks_alerts (security definer, same owner) calls it, so no signed-in role gets it: it reads box dates of any company.

-- 2) the bell reminder
do $$
declare d text; n text; br text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if position('public.kl_step_plans' in d) > 0 then raise notice '1430: rks_alerts already reminds Kinetic NVOCC plans'; return; end if;
  if position('v_admin' in d) = 0 then raise exception '1430: rks_alerts text not as expected (no v_admin); nothing changed'; end if;
  br := $b$    union all
    -- 1430: Kinetic NVOCC lifecycle plans (kl_step_plans), the same reminder as RKS planned step dates
    select 'step_confirm'::text, 'amber'::text,
           (case when p.d > ((now() at time zone 'Asia/Kolkata')::date) then 'Coming up: ' || p.step_name || ' on ' || to_char(p.d, 'DD Mon YYYY')
                 else 'Did "' || p.step_name || '" get completed?' end)::text,
           (case when p.d > ((now() at time zone 'Asia/Kolkata')::date) then p.ref || ' · ' || (p.d - ((now() at time zone 'Asia/Kolkata')::date)) || case when p.d - ((now() at time zone 'Asia/Kolkata')::date) = 1 then ' day' else ' days' end || ' to go · tick it once it happens'
                 else p.ref || ' · planned ' || to_char(p.d, 'DD Mon YYYY') end)::text,
           ('/nvocc/' || p.bid || '?tab=lifecycle')::text,
           ((case when p.d > ((now() at time zone 'Asia/Kolkata')::date) then 'klu-' else 'klc-' end) || p.bid || '-' || p.step_key || '-' || ((now() at time zone 'Asia/Kolkata')::date))::text
      from (
        select b.id bid, b.booking_ref ref, sp.step_key, sp.step_name, sp.planned_on d
          from public.kl_step_plans sp join public.bookings b on b.id = sp.booking_id
         where sp.tenant_id = v_ten and b.tenant_id = v_ten and public.can_read_nvocc()
           and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
           and coalesce(b.workflow_status, '') not in ('Hold', 'Cancelled')
           and sp.planned_on >= ((now() at time zone 'Asia/Kolkata')::date) - 30
           and (v_admin or sp.step_key not in ('lc_rates_set', 'lc_agent_soa', 'lc_close'))
           and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)
           and case when sp.box_step then not public._kl_box_step_done(b.id, sp.step_key)
                    else not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = sp.step_key and m.completed_at is not null) end
      ) p
$b$;
  n := replace(d, E'    union all\n    select ''quote_expiring''', br || E'    union all\n    select ''quote_expiring''');
  if n = d then raise exception '1430: rks_alerts text not as expected (no quote_expiring branch); nothing changed'; end if;
  execute n;
end $$;

-- 3) comments on an NVOCC booking
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.record_comments'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%table_name%' loop
    execute format('alter table public.record_comments drop constraint %I', c);
  end loop;
end $$;
alter table public.record_comments add constraint record_comments_table_name_check
  check (table_name in ('ff_shipments', 'invoices', 'soa_months', 'bookings'));

do $$
declare d text; n text; anchor text := '  else raise exception ''Comments are not available here.''';
begin
  d := pg_get_functiondef('public.add_record_comment(text,uuid,text,uuid[])'::regprocedure);
  if position('p_table = ''bookings''' in d) > 0 then raise notice '1430: add_record_comment already takes bookings'; return; end if;
  if position(anchor in d) = 0 then raise exception '1430: add_record_comment text not as expected; nothing changed'; end if;
  n := replace(d, anchor, $x$  elsif p_table = 'bookings' then select booking_ref into v_ref from public.bookings where id = p_record and tenant_id = v_ten; v_link := '/nvocc/' || p_record || '?tab=comments';
$x$ || anchor);
  execute n;
end $$;

create or replace function public.kl_booking_comments(p_booking uuid)
returns table (id uuid, author_id uuid, author_name text, author_role text, body text, created_at timestamptz, files jsonb)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t) then return; end if;
  return query
  select c.id, c.author_id, c.author_name, m.role, c.body, c.created_at, c.files
    from public.record_comments c
    left join public.memberships m on m.user_id = c.author_id and m.tenant_id = v_t
   where c.tenant_id = v_t and c.table_name = 'bookings' and c.record_id = p_booking
   order by c.created_at;
end $$;
revoke all on function public.kl_booking_comments(uuid) from public, anon;
grant execute on function public.kl_booking_comments(uuid) to authenticated;

commit;
