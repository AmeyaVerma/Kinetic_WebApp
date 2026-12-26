-- A second run stops here and changes nothing; 3684_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3684 and signature = '(done)') then raise exception '3684 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3684 (C4): "Pass to a colleague" for Kinetic, freight and NVOCC (switch pass_to). A job stands on one freight booking or on one NVOCC booking, never on both. Only an active colleague
-- of the company who may open that booking is offered: no test login, and nobody on the MD view, which has no list to put it in. RKS is as it was.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3684: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3684, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
alter table public.work_items add column if not exists booking_id uuid references public.bookings(id) on delete cascade;
alter table public.work_items alter column ff_shipment_id drop not null;
do $c$ begin if not exists (select 1 from pg_constraint where conname = 'work_items_one_booking') then alter table public.work_items add constraint work_items_one_booking check ((ff_shipment_id is null) <> (booking_id is null)); end if; end $c$;
create index if not exists work_items_booking_idx on public.work_items (booking_id) where booking_id is not null;

create or replace function public._may_open_booking(p_user uuid, p_tenant uuid, p_kind text) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id cross join lateral unnest(case p_kind when 'nvocc' then array['kbookings.nvocc_list.view', 'kb.shipment.view', 'kb.overview.view'] else array['bookings.list.view', 'rb.shipment.view', 'kbookings.ff_list.view', 'kf.shipment.view'] end) k
    where m.user_id = p_user and m.tenant_id = p_tenant and m.role not in ('customer', 'agent') and p.status = 'Active' and not coalesce(m.simple_view, false) and coalesce(p.name, '') !~* '^test\y' and (m.role = 'admin' or public.access_new(p_tenant, p_user, m.role, k)))
$function$;
create or replace function public.pass_members(p_ff uuid default null, p_booking uuid default null) returns table(user_id uuid, name text) language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_kind text := case when p_booking is not null then 'nvocc' else 'ff' end;
begin
  if not public.feature_on(v_t, 'pass_to') or not public.is_staff() or not (case v_kind when 'nvocc' then public.can_read_nvocc() else public.can_read_ff() end) then raise exception 'You cannot pass this booking on.' using errcode = 'insufficient_privilege'; end if;
  return query select m.user_id, coalesce(nullif(btrim(p.known_as), ''), p.name, p.email) from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = v_t and m.user_id <> auth.uid() and public._may_open_booking(m.user_id, v_t, v_kind) order by 2;
end $function$;
revoke all on function public._may_open_booking(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.pass_members(uuid, uuid) from public, anon;
grant execute on function public.pass_members(uuid, uuid) to authenticated;

select pg_temp.swap('public.work_assign(jsonb)', $a$v_what text := trim(coalesce(p ->> 'what', ''));$a$, $b$v_what text := trim(coalesce(p ->> 'what', '')); v_bk uuid := (p ->> 'booking_id')::uuid; v_pass boolean := not public.is_rks_tenant(v_ten) and public.feature_on(v_ten, 'pass_to');$b$);
select pg_temp.swap('public.work_assign(jsonb)', $a$public.can('rb.lifecycle.view'))) then$a$, $b$public.can('rb.lifecycle.view')) or (v_pass and public.is_staff() and (case when v_bk is not null then public.can_read_nvocc() else public.can_read_ff() end))) then$b$);
select pg_temp.swap('public.work_assign(jsonb)', $a$  select ref into v_ref from public.ff_shipments where id = v_ff and tenant_id = v_ten and deleted_at is null;
$a$, $b$  if v_bk is not null and (not v_pass or v_ff is not null) then raise exception 'Choose one booking.' using errcode = 'restrict_violation'; end if;
  if v_bk is not null then select booking_ref into v_ref from public.bookings where id = v_bk and tenant_id = v_ten and module = 'nvocc';
  else select ref into v_ref from public.ff_shipments where id = v_ff and tenant_id = v_ten and deleted_at is null; end if;
$b$);
select pg_temp.swap('public.work_assign(jsonb)', $a$  if coalesce(p ->> 'ref_kind', 'booking') not in$a$, $b$  if v_pass and not public._may_open_booking(v_who, v_ten, case when v_bk is not null then 'nvocc' else 'ff' end) then raise exception 'This colleague cannot open the booking. Choose somebody else.' using errcode = 'restrict_violation'; end if;
  if coalesce(p ->> 'ref_kind', 'booking') not in$b$);
select pg_temp.swap('public.work_assign(jsonb)', $a$created_by, created_by_name)$a$, $b$created_by, created_by_name, booking_id)$b$);
select pg_temp.swap('public.work_assign(jsonb)', $a$auth.uid(), v_me) returning id$a$, $b$auth.uid(), v_me, v_bk) returning id$b$);
select pg_temp.swap('public.work_assign(jsonb)', $a$case when public.is_rks_tenant(v_ten) then '/freight/' || v_ff else$a$, $b$case when v_bk is not null then '/nvocc/' || v_bk when public.is_rks_tenant(v_ten) or v_pass then '/freight/' || v_ff else$b$);

select pg_temp.swap('public.work_set_status(uuid,text)', $a$declare w public.work_items%rowtype;$a$, $b$declare w public.work_items%rowtype; v_on boolean; v_link text;$b$);
select pg_temp.swap('public.work_set_status(uuid,text)', $a$  if not found then raise exception 'That work item does not exist.' using errcode = 'no_data_found'; end if;$a$, $b$  if not found then raise exception 'That work item does not exist.' using errcode = 'no_data_found'; end if;
  v_on := public.feature_on(w.tenant_id, 'pass_to'); v_link := coalesce('/nvocc/' || w.booking_id, '/freight/' || w.ff_shipment_id);$b$);
select pg_temp.swap('public.work_set_status(uuid,text)', $a$and public.is_rks_tenant(w.tenant_id) then$a$, $b$and v_on then$b$, 2);
select pg_temp.swap('public.work_set_status(uuid,text)', $a$link = '/freight/' || w.ff_shipment_id$a$, $b$link = v_link$b$);
select pg_temp.swap('public.work_set_status(uuid,text)', $a$(select ref from public.ff_shipments where id = w.ff_shipment_id) || ' · by '$a$, $b$coalesce((select ref from public.ff_shipments where id = w.ff_shipment_id), (select booking_ref from public.bookings where id = w.booking_id)) || ' · by '$b$);
select pg_temp.swap('public.work_set_status(uuid,text)', $a$'a colleague'), '/freight/' || w.ff_shipment_id)$a$, $b$'a colleague'), v_link)$b$);

select pg_temp.swap('public.work_tick()', $a$    select ref into v_ref from public.ff_shipments where id = w.ff_shipment_id;$a$, $b$    select coalesce((select ref from public.ff_shipments where id = w.ff_shipment_id), (select booking_ref from public.bookings where id = w.booking_id)) into v_ref;$b$, 2);
select pg_temp.swap('public.work_tick()', $a$'DD Mon HH24:MI'), '/work');$a$, $b$'DD Mon HH24:MI'), coalesce('/nvocc/' || w.booking_id, '/work'));$b$, 2);
select pg_temp.swap('public.tg_work_closed_clears_notes()', $a$    select ref into v_ref from public.ff_shipments where id = new.ff_shipment_id;$a$, $b$    select coalesce((select ref from public.ff_shipments where id = new.ff_shipment_id), (select booking_ref from public.bookings where id = new.booking_id)) into v_ref;$b$);

insert into public._functions_before (migration, signature, body) select 3684, 'public.rks_my_passes()', pg_get_functiondef('public.rks_my_passes()'::regprocedure) on conflict do nothing;
drop function public.rks_my_passes();
-- the same rows as before with one more column at the end: the NVOCC booking. ff_id is empty on those
create function public.rks_my_passes() returns table(id uuid, ff_id uuid, ref text, what text, note text, due_at timestamptz, to_me boolean, from_name text, to_name text, status text, created_at timestamptz, done_at timestamptz, booking_id uuid)
language sql stable security definer set search_path to 'public' as $function$
  select w.id, w.ff_shipment_id, coalesce(s.ref, b.booking_ref), w.what, w.note, w.due_at, w.assignee = auth.uid(), coalesce(nullif(btrim(c.known_as), ''), w.created_by_name), coalesce(nullif(btrim(p.known_as), ''), p.name), w.status, w.created_at, w.done_at, w.booking_id
    from public.work_items w left join public.ff_shipments s on s.id = w.ff_shipment_id left join public.bookings b on b.id = w.booking_id left join public.profiles p on p.id = w.assignee left join public.profiles c on c.id = w.created_by
   where w.tenant_id = public.auth_tenant_id() and public.feature_on(w.tenant_id, 'pass_to') and (s.id is not null and s.deleted_at is null or b.id is not null)
     and (w.assignee = auth.uid() and w.status = 'Open' or w.created_by = auth.uid() and w.assignee is distinct from auth.uid() and (w.status = 'Open' or w.status = 'Done' and w.done_at > now() - interval '3 days'))
   order by w.due_at nulls last, w.created_at limit 200
$function$;
revoke all on function public.rks_my_passes() from public, anon;
grant execute on function public.rks_my_passes() to authenticated;

insert into public._functions_before (migration, signature, body) values (3684, '(done)', 'select 1');
notify pgrst, 'reload schema';
