-- A second run stops here and changes nothing; 3740_undo.sql opens it again. Run as one transaction, after 3721.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3740 and signature = '(done)') then raise exception '3740 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* U1 (the owner, 26 Dec 2026: "make sure the BL approval screen is like the invoice approval screen"). Kinetic NVOCC House and Master BLs only, behind the switch bl_approval_screen (false here, 3749 turns it on).
   What the screen needs besides the request itself (public.approvals, bl_draft_to_real), which stays the only truth of who asked and who decided:
   1. kl_bl_rounds: each time a BL is sent, the text of its boxes as the sender's screen showed them, so that the next time only what changed has to be read.
   2. kl_bl_remarks: what an Admin says without deciding, or with his yes. The words of a refusal stay where they are, on the request.
   3. kl_bl_approval_list: the lists of the screen. An Admin sees every BL that was sent; staff with Documents see the BLs they sent themselves; nobody else gets a row.
   The rule does not change: one Admin approves (3500), and our signature goes on by itself (3720). */
insert into public.kl_settings (tenant_id, key, value, note, updated_by) select t.id, 'bl_approval_screen', 'false'::jsonb, 'BL approvals on their own screen, like the invoice approvals', 'migration 3740' from public.tenants t where t.company_kind = 'kinetic' on conflict (tenant_id, key) do nothing;
insert into public.kl_settings (tenant_id, key, value, note, updated_by) select t.id, 'bl_si_compare', 'false'::jsonb, 'The SI from the customer beside the BL, with what differs', 'migration 3740' from public.tenants t where t.company_kind = 'kinetic' on conflict (tenant_id, key) do nothing;

create table if not exists public.kl_bl_rounds (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, bl_id uuid not null references public.bls(id) on delete cascade, approval_id uuid not null references public.approvals(id) on delete cascade,
  stamp text not null, note text, shown jsonb, sent_by uuid, sent_by_name text, sent_at timestamptz not null default clock_timestamp());
create index if not exists kl_bl_rounds_bl on public.kl_bl_rounds (bl_id, sent_at desc);
create index if not exists kl_bl_rounds_approval on public.kl_bl_rounds (approval_id);
create table if not exists public.kl_bl_remarks (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, bl_id uuid not null references public.bls(id) on delete cascade, approval_id uuid not null references public.approvals(id) on delete cascade,
  kind text not null check (kind in ('comment', 'approved')), body text not null, by_id uuid, by_name text, at timestamptz not null default clock_timestamp());
create index if not exists kl_bl_remarks_approval on public.kl_bl_remarks (approval_id, at);
alter table public.kl_bl_rounds enable row level security; alter table public.kl_bl_remarks enable row level security;
revoke all on public.kl_bl_rounds, public.kl_bl_remarks from public, anon, authenticated; -- only through the functions below

-- ---------- who may look: the switch, the company, and the same right as for a BL's documents (_kl_bl_may_see, 3720)
create or replace function public._kl_bl_screen(p_key text) returns uuid language sql stable security definer set search_path to 'public' as $$
  select c.id from (select public.auth_tenant_id() id) c where public.kl_tenant(c.id) and public.feature_on(c.id, p_key) and public._kl_bl_may_see() $$;
revoke all on function public._kl_bl_screen(text) from public, anon, authenticated;

-- ---------- sending: the request as before (3500), and what the BL said at that moment
create or replace function public.kl_bl_send(p_bl uuid, p_note text default null, p_shown jsonb default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; a public.approvals%rowtype; v_me text; v_note text := nullif(left(trim(coalesce(p_note, '')), 1000), '');
begin
  if p_shown is not null and (jsonb_typeof(p_shown) <> 'object' or length(p_shown::text) > 200000) then raise exception 'What the BL shows could not be kept.' using errcode = 'check_violation'; end if;
  v_id := public.kl_bl_send_for_approval(p_bl, null); -- every rule and right is checked there
  select * into a from public.approvals where id = v_id; select name into v_me from public.profiles where id = auth.uid();
  insert into public.kl_bl_rounds (tenant_id, bl_id, approval_id, stamp, note, shown, sent_by, sent_by_name) values (a.tenant_id, p_bl, v_id, a.payload ->> 'stamp', v_note, p_shown, auth.uid(), coalesce(v_me, 'Staff'));
  return v_id;
end $$;
revoke all on function public.kl_bl_send(uuid, text, jsonb) from public, anon; grant execute on function public.kl_bl_send(uuid, text, jsonb) to authenticated;

-- ---------- the lists. One row for each request; `latest` is the newest of its BL. status: Waiting; Changed = the BL is not what was sent or approved any more, so it is sent again; Approved; Rejected; Withdrawn = the BL is gone.
create or replace function public.kl_bl_approval_list() returns jsonb language sql stable security definer set search_path to 'public' as $$
  with me as (select public._kl_bl_screen('bl_approval_screen') t, public.is_admin() adm, auth.uid() uid),
  asked as materialized (
    select a.*, public.try_uuid(a.entity_id) bl
      -- the newest of everybody's: a BL that a colleague sent again is no longer waiting for the first sender to correct it
      from (select x.*, row_number() over (partition by x.entity_id order by x.requested_at desc, x.id) = 1 latest from public.approvals x where x.tenant_id = (select t from me) and x.entity_type = 'bl_draft_to_real') a, me
     where me.adm or a.requested_by_user = me.uid
     order by (a.status = 'Pending') desc, a.requested_at desc limit 400)
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'bl_id', l.id, 'booking_id', b.id, 'booking', b.booking_ref, 'ref', coalesce(l.bl_number, a.payload ->> 'bl_number'), 'doc_kind', coalesce(a.payload ->> 'bl_type', l.bl_type), 'role', l.role,
      'party', coalesce(nullif(split_part(coalesce(l.current_fields #>> '{bl_edits,consignor}', b.shipper, ''), E'\n', 1), ''), b.booking_party_name), 'route', concat_ws(' to ', nullif(b.pol, ''), nullif(b.pod, '')),
      'bl_status', l.status, 'seen', a.payload ->> 'stamp', 'status', s.st, 'sent_by', a.requested_by, 'sent_by_me', a.requested_by_user = me.uid, 'sent_at', a.requested_at, 'sent_note', r.note, 'closed_at', a.decided_at, 'latest', a.latest,
      'for_me', me.adm and s.st = 'Waiting', 'resent', r.id is not null and exists (select 1 from public.kl_bl_rounds o where o.bl_id = l.id and o.sent_at < r.sent_at),
      'people', jsonb_build_array(jsonb_build_object('step', 1, 'name', coalesce(case when a.status <> 'Pending' then a.decided_by end, 'Admin'), 'decision', case when a.status in ('Approved', 'Rejected') then a.status end,
          'comment', case a.status when 'Rejected' then a.reject_reason when 'Approved' then (select m.body from public.kl_bl_remarks m where m.approval_id = a.id and m.kind = 'approved' order by m.at desc limit 1) end, 'at', a.decided_at)),
      'comments', coalesce((select jsonb_agg(jsonb_build_object('name', m.by_name, 'comment', m.body, 'at', m.at) order by m.at) from public.kl_bl_remarks m where m.approval_id = a.id and m.kind = 'comment'), '[]')
    ) order by case when a.status = 'Pending' then a.requested_at end, coalesce(a.decided_at, a.requested_at) desc), '[]')
    from me, asked a join public.bls l on l.id = a.bl join public.bookings b on b.id = l.booking_id
    -- only the newest request of a BL that is still a draft can have become old: nothing else is worked out again
    cross join lateral (select case when l.status = 'Cancelled' then case a.status when 'Pending' then 'Withdrawn' else a.status end
        when a.status = 'Rejected' or not a.latest or l.status <> 'Draft' then case a.status when 'Pending' then 'Changed' else a.status end
        when a.payload ->> 'stamp' is distinct from public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields) then 'Changed' when a.status = 'Pending' then 'Waiting' else a.status end st) s
    left join lateral (select x.* from public.kl_bl_rounds x where x.approval_id = a.id order by x.sent_at desc limit 1) r on true $$;
revoke all on function public.kl_bl_approval_list() from public, anon; grant execute on function public.kl_bl_approval_list() to authenticated;

-- ---------- the one number on the menu, on Home and in the MD view: BLs an Admin can decide now. One that was changed after it was sent waits for its sender, not for the Admin.
create or replace function public.kl_bl_approval_count() returns integer language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.approvals a join public.bls l on l.id = public.try_uuid(a.entity_id)
   where a.tenant_id = public._kl_bl_screen('bl_approval_screen') and public.is_admin() and a.entity_type = 'bl_draft_to_real' and a.status = 'Pending' and l.status = 'Draft'
     and a.payload ->> 'stamp' is not distinct from public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields) $$;
revoke all on function public.kl_bl_approval_count() from public, anon; grant execute on function public.kl_bl_approval_count() to authenticated;

-- ---------- an Admin's words, without deciding or with his yes; the sender is told of the first (he hears of a decision anyway)
create or replace function public.kl_bl_approval_say(p_approval uuid, p_comment text, p_with_yes boolean default false) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text; v text := left(trim(coalesce(p_comment, '')), 1000);
begin
  if public._kl_bl_screen('bl_approval_screen') is null or not public.is_admin() then raise exception 'Only an Admin comments on a BL that waits for approval.' using errcode = 'insufficient_privilege'; end if;
  if v = '' then raise exception 'Write a comment first.' using errcode = 'check_violation'; end if;
  select * into a from public.approvals where id = p_approval and tenant_id = public.auth_tenant_id() and entity_type = 'bl_draft_to_real';
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_with_yes and (a.status <> 'Approved' or a.decided_by is distinct from v_me) or not p_with_yes and a.status <> 'Pending' then raise exception 'This BL is no longer waiting.' using errcode = 'restrict_violation'; end if;
  insert into public.kl_bl_remarks (tenant_id, bl_id, approval_id, kind, body, by_id, by_name) values (a.tenant_id, a.entity_id::uuid, a.id, case when p_with_yes then 'approved' else 'comment' end, v, auth.uid(), coalesce(v_me, 'Admin'));
  if not p_with_yes and a.requested_by_user is not null and a.requested_by_user <> auth.uid() then
    perform public.notify_user(a.tenant_id, a.requested_by_user, 'request_decided', 'A comment on BL ' || coalesce(a.payload ->> 'bl_number', ''), v || ' · ' || coalesce(v_me, 'Admin'), '/bl-approvals?open=' || a.id);
  end if;
end $$;
revoke all on function public.kl_bl_approval_say(uuid, text, boolean) from public, anon; grant execute on function public.kl_bl_approval_say(uuid, text, boolean) to authenticated;

-- ---------- what the BL said the time before: for the Admin, and for the person who sent it
create or replace function public.kl_bl_round_before(p_approval uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('was', o.shown, 'was_at', o.sent_at)
    from public.approvals a join lateral (select * from public.kl_bl_rounds x where x.approval_id = a.id order by x.sent_at desc limit 1) r on true
    join lateral (select * from public.kl_bl_rounds x where x.bl_id = r.bl_id and x.sent_at < r.sent_at order by x.sent_at desc limit 1) o on true
   where a.id = p_approval and a.tenant_id = public._kl_bl_screen('bl_approval_screen') and (public.is_admin() or a.requested_by_user = auth.uid()) $$;
revoke all on function public.kl_bl_round_before(uuid) from public, anon; grant execute on function public.kl_bl_round_before(uuid) to authenticated;

insert into public._functions_before (migration, signature, body) values (3740, '(done)', 'select 1');
notify pgrst, 'reload schema';
