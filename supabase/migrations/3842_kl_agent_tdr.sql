-- A second run stops here and changes nothing; 3842_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3842 and signature = '(done)') then raise exception '3842 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3842 (docs/KINETIC_PORTAL_RULES.md, Agent portal, rule 6, 26 Dec 2026): the TDR. After 3841.
-- One per vessel, voyage, load port and POD agent, with the House BLs and the containers on each. Staff press Send once: the portal shows it with the BL copies, and it is mailed when the company has a sender.
-- A new version takes the place of the one before. No other booking document reaches an agent by itself (3840).
create table if not exists public.kl_tdrs (
  id uuid primary key, tenant_id uuid not null references public.tenants(id), agent_id uuid not null references public.agents(id), call_key jsonb not null, version int not null,
  vessel text, voyage text, pol text, pod text, sailed_on date, rows jsonb not null, bls int not null, boxes int not null,
  mail_to text, mail text not null default 'not sent' check (mail in ('queued', 'not sent')), sent_at timestamptz not null default now(), sent_by uuid, sent_by_name text, replaced_at timestamptz);
create unique index if not exists kl_tdrs_one_live on public.kl_tdrs (tenant_id, call_key) where replaced_at is null;
create index if not exists kl_tdrs_agent on public.kl_tdrs (agent_id) where replaced_at is null;
create table if not exists public.kl_tdr_docs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, tdr_id uuid not null references public.kl_tdrs(id), bl_id uuid references public.bls(id) on delete cascade, booking_id uuid references public.bookings(id) on delete cascade,
  storage_path text not null unique, file_name text not null);
create index if not exists kl_tdr_docs_tdr on public.kl_tdr_docs (tdr_id);
create index if not exists kl_tdr_docs_booking on public.kl_tdr_docs (booking_id);
alter table public.kl_tdrs enable row level security; alter table public.kl_tdr_docs enable row level security;
revoke all on public.kl_tdrs, public.kl_tdr_docs from public, anon, authenticated;
comment on table public.kl_tdrs is '3842: every TDR sent to a POD agent, with its lines as they were. Read and written only by functions.';
comment on table public.kl_tdr_docs is '3842: the files sent with a TDR: the TDR itself (no BL) and the copies of the House BLs';
create trigger kl_tdrs_audit after insert or update or delete on public.kl_tdrs for each row execute function public.audit_row_change();
create trigger kl_tdr_docs_audit after insert or update or delete on public.kl_tdr_docs for each row execute function public.audit_row_change();

-- ---------- helpers, also used by 3843 and 3844
create or replace function public._kl_agent_need() returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public._kl_agent_now();
begin
  if v is null and public.portal_me_agent() is not null and public._agent_portal_on(public.auth_tenant_id()) and public._kl_agent_agreement(public.portal_me_agent()) is null then raise exception '%', public._kl_agent_no() using errcode = 'insufficient_privilege'; end if;
  if v is null then raise exception 'This is for the logins of an agent.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;
-- a login for gate moves only gets no papers and no requests
create or replace function public._kl_agent_gate_only() returns boolean language sql stable security definer set search_path to 'public' as $$ select coalesce(public.portal_role() = 'Gate moves', false) $$;
-- the people who answer the portal: the same as for customers, or only the Admins. What stands in Approvals is told by 3840 already
create or replace function public._kl_agent_tell_staff(p_title text, p_body text, p_link text, p_admins boolean default false) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); u uuid;
begin
  if not public._agent_portal_on(v_t) then return; end if;
  for u in select a from public._portal_alert(v_t, 'cust.portal.view') a where not p_admins or exists (select 1 from public.memberships m where m.user_id = a and m.tenant_id = v_t and m.role = 'admin') loop
    perform public.notify_user(v_t, u, 'approval_waiting', left(p_title, 200), left(p_body, 300), p_link);
  end loop;
end $$;
create or replace function public._kl_box_text(p_tenant uuid, p_booking uuid, p_nos text[] default null) returns table(boxes int, box_text text) language sql stable security definer set search_path to 'public' as $$
  with q as (select upper(coalesce(nullif(btrim(x.size_group), ''), 'BOX')) s, count(*)::int n from public._kl_boxes(p_tenant, array[p_booking]) x where p_nos is null or upper(btrim(x.container_no)) = any (p_nos) group by 1)
  select case when exists (select 1 from q) or p_nos is not null then coalesce((select sum(q.n) from q)::int, 0) else coalesce(b.container_qty, 0) end,
         case when exists (select 1 from q) or p_nos is not null then (select string_agg(q.n || 'X' || q.s, ', ' order by q.s) from q) when b.container_qty > 0 then b.container_qty || 'X' || upper(coalesce(nullif(btrim(b.container_type), ''), 'BOX')) end
    from public.bookings b where b.id = p_booking $$;

-- the BL copy waits for our money: an invoice that is not made or not paid, unless an Admin passed it. Freight that this agent still has to collect does not hold it: they need the copy for that
create or replace function public._kl_tdr_held(p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public._kl_release_rows(p_booking) r where not r.ok and r.part = 'money' and r.for_bl and not r.pass_bl and r.key <> 'agent') $$;

-- one line per House BL (or per booking that has none yet) of the ships that sailed. Containers per BL: by the split on the BL page, all of the booking where it has one BL and no split
create or replace function public._kl_tdr_rows(p_tenant uuid, p_from date, p_key jsonb default null)
returns table(call_key jsonb, booking_id uuid, ref text, vessel text, voyage text, pol text, pod text, sailed date, agent_id uuid, bl_id uuid, bl_no text, bl_status text, bl_rev int, amending boolean, held boolean, boxes int, box_text text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (
    select x.id, x.booking_ref, btrim(x.vessel_name) ves, nullif(btrim(x.voyage_no), '') voy, btrim(x.pol) pl, btrim(x.pod) pd, coalesce(x.shipped_on_board, public.kl_local_date(x.etd)) d, coalesce(x.pod_agent_id, public.try_uuid(x.destination_agent_id)) ag,
           jsonb_build_object('vessel', k.a, 'voyage', k.b, 'pol', k.c, 'agent', coalesce(x.pod_agent_id, public.try_uuid(x.destination_agent_id))) key
      from public.bookings x cross join lateral (select upper(regexp_replace(btrim(x.vessel_name), '\s+', ' ', 'g')) a, upper(regexp_replace(btrim(coalesce(x.voyage_no, '')), '\s+', ' ', 'g')) b, upper(regexp_replace(btrim(coalesce(x.pol, '')), '\s+', ' ', 'g')) c) k
     where x.tenant_id = p_tenant and x.module = 'nvocc' and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and coalesce(x.workflow_status, '') <> 'Cancelled' and not coalesce(x.is_test, false)
       and nullif(btrim(x.vessel_name), '') is not null and coalesce(x.shipped_on_board, public.kl_local_date(x.etd)) between p_from - 45 and public.kl_local_date(now()) -- the ship has left, or was due to
       and not public._kl_we_are_agent_on(x.tenant_id, x.pod, coalesce(x.booking_date, public.kl_local_date(x.created_at)))),
  -- the same voyage number used again long after is another call; a call is listed whole when its last sailing is from the day asked for
  g as (select b.*, max(b.d) over (partition by b.key) last from b where p_key is null or b.key = p_key),
  h as (select g.id gid, l.id, l.bl_number, l.status, (select array_agg(distinct upper(btrim(c.container_no))) from public.bl_containers c where c.bl_id = l.id) nos,
               count(*) over (partition by g.id) n, bool_or(exists (select 1 from public.bl_containers c where c.bl_id = l.id)) over (partition by g.id) split,
               (select count(*)::int from public.bl_amendments a where a.bl_id = l.id and a.status = 'Reissued') rev, exists (select 1 from public.bl_amendments a where a.bl_id = l.id and a.status = 'Approved') amending
          from g join public.bls l on l.booking_id = g.id and l.role = 'House' and l.status <> 'Cancelled')
  select g.key, g.id, g.booking_ref, g.ves, g.voy, g.pl, g.pd, g.d, g.ag, h.id, h.bl_number, h.status, coalesce(h.rev, 0), coalesce(h.amending, false), case when h.status in ('Issued', 'Released') then public._kl_tdr_held(g.id) else false end, t.boxes, t.box_text
    from g left join h on h.gid = g.id
   cross join lateral public._kl_box_text(p_tenant, g.id, case when h.id is null or h.n = 1 and not h.split then null else coalesce(h.nos, '{}') end) t
   where g.d >= g.last - 45 and g.last >= p_from $$;
-- what makes a TDR out of date
create or replace function public._kl_tdr_stamp(p_rows jsonb, p_on date) returns text language sql immutable set search_path to 'public' as $$
  select md5(coalesce(p_on::text, '') || coalesce(string_agg(concat_ws('|', r ->> 'booking_id', r ->> 'ref', r ->> 'bl_id', r ->> 'bl_no', r ->> 'bl_status' in ('Issued', 'Released'), r ->> 'bl_rev', r ->> 'boxes', r ->> 'box_text'), ';' order by r ->> 'booking_id', r ->> 'bl_id'), ''))
    from jsonb_array_elements(p_rows) r $$;
create or replace function public._kl_tdr_calls(p_tenant uuid, p_from date, p_key jsonb default null)
returns table(call_key jsonb, vessel text, voyage text, pol text, pod text, sailed_on date, agent_id uuid, rows jsonb, amending text) language sql stable security definer set search_path to 'public' as $$
  select r.call_key, min(r.vessel), min(r.voyage), min(r.pol), string_agg(distinct r.pod, ', '), min(r.sailed), min(r.agent_id::text)::uuid,
         jsonb_agg(jsonb_build_object('booking_id', r.booking_id, 'ref', r.ref, 'bl_id', r.bl_id, 'bl_no', r.bl_no, 'bl_status', r.bl_status, 'bl_rev', r.bl_rev, 'boxes', r.boxes, 'box_text', r.box_text, 'amending', r.amending, 'held', r.held) order by r.ref, r.bl_no nulls last),
         string_agg(r.bl_no, ', ' order by r.bl_no) filter (where r.amending)
    from public._kl_tdr_rows(p_tenant, p_from, p_key) r group by r.call_key $$;

-- ---------- staff
create or replace function public.kl_tdr_list(p_from date default null) returns jsonb language plpgsql stable security definer set search_path to 'public' set jit to 'off' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if public._portal_fenced() or not (public.can_read_nvocc() or public.can_write_documents()) then raise exception 'You do not have access to documents. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  if not public._agent_portal_on(v_t) then raise exception 'The agent portal is not switched on yet.' using errcode = 'restrict_violation'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('key', c.call_key, 'vessel', c.vessel, 'voyage', c.voyage, 'pol', c.pol, 'pod', c.pod, 'etd', c.sailed_on, 'sailed_on', c.sailed_on, 'agent_id', a.id, 'agent', a.name, 'email', nullif(btrim(a.email), ''), 'bls', c.rows,
        'sent', case when t.id is not null then jsonb_build_object('id', t.id, 'version', t.version, 'sent_at', t.sent_at, 'by', t.sent_by_name, 'mail', t.mail) end,
        'paid_since', f.nos, 'changed', t.id is not null and (f.nos is not null or public._kl_tdr_stamp(t.rows, t.sailed_on) <> public._kl_tdr_stamp(c.rows, c.sailed_on))) order by c.sailed_on desc, c.vessel, c.voyage, a.name), '[]')
    from public._kl_tdr_calls(v_t, coalesce(p_from, public.kl_local_date(now()) - 60)) c left join public.agents a on a.id = c.agent_id and a.tenant_id = v_t
    left join public.kl_tdrs t on t.tenant_id = v_t and t.call_key = c.call_key and t.replaced_at is null
    -- held back when it was sent, and free to go now
    left join lateral (select string_agg(n ->> 'bl_no', ', ' order by n ->> 'bl_no') nos from jsonb_array_elements(t.rows) o join jsonb_array_elements(c.rows) n on n ->> 'bl_id' = o ->> 'bl_id' where (o ->> 'held')::boolean and not (n ->> 'held')::boolean) f on true);
end $$;

create or replace function public.kl_tdr_send(p_id uuid, p_key jsonb, p_docs jsonb, p_mail_to text default null) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); c record; a public.agents%rowtype; v_me text; v_ver int; d record; v_dir text; v text; v_to text[]; v_mail text := 'not sent'; s public.company_email_settings%rowtype; v_ship text; v_body text; v_out uuid; m text; v_held text; v_copies int;
begin
  if not public.can_write_documents() or public._portal_fenced() then raise exception 'You do not have access to documents. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  if not public._agent_portal_on(v_t) then raise exception 'The agent portal is not switched on yet.' using errcode = 'restrict_violation'; end if;
  if p_id is null or p_key is null or jsonb_typeof(p_key) <> 'object' then raise exception 'Choose the vessel again.' using errcode = 'no_data_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kl_tdr:' || v_t::text || p_key::text, 0));
  if exists (select 1 from public.kl_tdrs x where x.id = p_id) then raise exception 'This TDR was sent already.' using errcode = 'unique_violation'; end if;
  select * into c from public._kl_tdr_calls(v_t, date '2000-02-15', p_key);
  if not found then raise exception 'No booking has sailed on this vessel any more. Load the list again.' using errcode = 'no_data_found'; end if;
  select * into a from public.agents x where x.id = c.agent_id and x.tenant_id = v_t;
  if not found then raise exception 'Choose the POD agent on the bookings first.' using errcode = 'restrict_violation'; end if;
  if p_docs is null or jsonb_typeof(p_docs) <> 'array' then raise exception 'The TDR file is missing. Press Send again.' using errcode = 'no_data_found'; end if;
  v_dir := v_t::text || '/agent-tdr/' || p_id::text || '/';
  if (select count(*) from jsonb_array_elements(p_docs) x where nullif(x ->> 'bl_id', '') is null) <> 1 then raise exception 'The TDR file is missing. Press Send again.' using errcode = 'no_data_found'; end if;
  for d in select nullif(x ->> 'bl_id', '') bl, x ->> 'path' path from jsonb_array_elements(p_docs) x loop
    if d.bl is not null then
      select r ->> 'bl_status' into v from jsonb_array_elements(c.rows) r where r ->> 'bl_id' = d.bl;
      if not found then raise exception 'A BL copy does not belong to this vessel. Load the list again.' using errcode = 'restrict_violation'; end if;
      if v not in ('Issued', 'Released') then raise exception 'A BL that is not issued yet does not go to the agent.' using errcode = 'restrict_violation'; end if;
      if exists (select 1 from jsonb_array_elements(c.rows) r where r ->> 'bl_id' = d.bl and (r ->> 'held')::boolean) then raise exception 'The copy of % waits for payment. Send the TDR without it.', (select l.bl_number from public.bls l where l.id = d.bl::uuid) using errcode = 'restrict_violation'; end if;
      if exists (select 1 from public.bl_amendments x where x.bl_id = d.bl::uuid and x.status = 'Approved') then raise exception 'BL % is being amended. Re-issue it first, then send the TDR.', (select l.bl_number from public.bls l where l.id = d.bl::uuid) using errcode = 'restrict_violation'; end if;
    end if;
    if d.path is distinct from v_dir || coalesce(d.bl, 'tdr') || '.pdf' or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = d.path) then raise exception 'A file did not finish uploading. Press Send again.' using errcode = 'no_data_found'; end if;
  end loop;
  select string_agg(r ->> 'bl_no', ', ' order by r ->> 'bl_no') into v from jsonb_array_elements(c.rows) r where r ->> 'bl_status' in ('Issued', 'Released') and not (r ->> 'held')::boolean and not exists (select 1 from jsonb_array_elements(p_docs) x where x ->> 'bl_id' = r ->> 'bl_id')
     and not exists (select 1 from public.bl_amendments x where x.bl_id = (r ->> 'bl_id')::uuid and x.status = 'Approved');
  if v is not null then raise exception 'The copy of % is missing. The TDR goes together with the BL copies.', v using errcode = 'restrict_violation'; end if;
  select array_agg(distinct lower(btrim(x))) into v_to from unnest(regexp_split_to_array(coalesce(nullif(btrim(p_mail_to), ''), a.email, ''), '[,;\s]+')) x where btrim(x) <> '';
  foreach m in array coalesce(v_to, '{}') loop
    if m !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception '% is not an email address.', m using errcode = 'check_violation'; end if;
  end loop;
  if cardinality(v_to) > 10 then raise exception 'Give 10 email addresses at most.' using errcode = 'check_violation'; end if;

  select coalesce(nullif(btrim(name), ''), email, 'Staff') into v_me from public.profiles where id = auth.uid();
  select coalesce(max(x.version), 0) + 1 into v_ver from public.kl_tdrs x where x.tenant_id = v_t and x.call_key = c.call_key;
  update public.kl_tdrs set replaced_at = now() where tenant_id = v_t and call_key = c.call_key and replaced_at is null;
  insert into public.kl_tdrs (id, tenant_id, agent_id, call_key, version, vessel, voyage, pol, pod, sailed_on, rows, bls, boxes, mail_to, sent_by, sent_by_name)
  values (p_id, v_t, a.id, c.call_key, v_ver, c.vessel, c.voyage, c.pol, c.pod, c.sailed_on, c.rows, (select count(*) from jsonb_array_elements(c.rows) r where r ->> 'bl_id' is not null), (select coalesce(sum((r ->> 'boxes')::int), 0) from jsonb_array_elements(c.rows) r), array_to_string(v_to, ', '), auth.uid(), v_me);
  insert into public.kl_tdr_docs (tenant_id, tdr_id, bl_id, booking_id, storage_path, file_name)
  select v_t, p_id, y.bl, (select l.booking_id from public.bls l where l.id = y.bl), x ->> 'path', left(coalesce(nullif(btrim(x ->> 'file_name'), ''), 'file.pdf'), 200) from jsonb_array_elements(p_docs) x cross join lateral (select nullif(x ->> 'bl_id', '')::uuid bl) y;

  v_ship := concat_ws(' ', c.vessel, c.voyage); v_copies := jsonb_array_length(p_docs) - 1;
  select string_agg(r ->> 'bl_no', ', ' order by r ->> 'bl_no') into v_held from jsonb_array_elements(c.rows) r where (r ->> 'held')::boolean; -- the agent reads that the copy follows, not why
  perform public.portal_notify_party(v_t, a.id, 'agent', 'tdr', case when v_ver > 1 then 'New TDR for ' else 'TDR for ' end || v_ship, 'The TDR of ' || v_ship || ' from ' || coalesce(c.pol, 'the load port') || ' is on your portal' || case when v_copies > 0 then ', with the BL copies.' else '.' end || coalesce(' The BL copy of ' || v_held || ' follows.', ''), '/agent/tdr');
  -- the mail: the ERP's queue carries no files, so the lines are in the text and the files are on the portal
  select * into s from public.company_email_settings where tenant_id = v_t;
  if cardinality(v_to) > 0 and s.from_address is not null and public._mail_sender_ready(v_t) then
    v_body := 'Dear ' || a.name || ',' || E'\n\n' || 'Vessel: ' || v_ship || E'\n' || 'Port of loading: ' || coalesce(c.pol, '') || E'\n' || 'Port of discharge: ' || coalesce(c.pod, '') || E'\n' || 'Sailed: ' || public._day(c.sailed_on) || E'\n\n'
      || (select string_agg(coalesce(case when r ->> 'bl_status' in ('Issued', 'Released') then r ->> 'bl_no' end, 'BL not issued yet') || ', booking ' || (r ->> 'ref') || ': ' || coalesce(r ->> 'box_text', r ->> 'boxes'), E'\n' order by r ->> 'ref', r ->> 'bl_no') from jsonb_array_elements(c.rows) r)
      || E'\n\n' || 'Total containers: ' || (select sum((r ->> 'boxes')::int) from jsonb_array_elements(c.rows) r) || E'\n\n' || case when v_copies > 0 then 'The TDR and the BL copies are' else 'The TDR is' end || ' on the portal' || coalesce(': ' || rtrim(s.portal_url, '/') || '/agent/tdr', '.') || coalesce(E'\n' || 'The BL copy of ' || v_held || ' follows.', '') || E'\n\n' || coalesce(s.from_name, '');
    foreach m in array v_to loop
      v_out := null;
      insert into public.notification_outbox (tenant_id, event_type, channel, recipient, subject, body, entity_type, entity_id, status, provider, from_address, from_name, reply_to, link)
      values (v_t, 'agent_tdr', 'email', m, left(coalesce(s.subject_prefix || ': ', '') || 'TDR ' || v_ship || ', ' || concat_ws(' to ', c.pol, c.pod), 200), v_body, 'kl_tdr', p_id::text, 'Queued', 'off:' || s.from_address, s.from_address, s.from_name, s.reply_to, rtrim(s.portal_url, '/') || '/agent/tdr')
      returning id into v_out;
      if v_out is not null then v_mail := 'queued'; end if;
    end loop;
    update public.kl_tdrs set mail = v_mail where id = p_id and v_mail <> 'not sent';
  end if;
  return jsonb_build_object('id', p_id, 'version', v_ver, 'mail', v_mail, 'mail_to', array_to_string(v_to, ', '));
end $$;

-- ---------- agent: only the newest TDR of each ship, only the bookings that are still theirs
-- a BL copy goes away when the BL is cancelled or amended after it was sent; the TDR file when a booking on it has another agent now
create or replace function public._kl_agent_docs() returns table(id uuid, tdr_id uuid, booking_id uuid, bl_id uuid, kind text, name text, sent_at timestamptz, tenant_id uuid, storage_path text) language sql stable security definer set search_path to 'public' as $$
  with me as materialized (select public._kl_agent_now() a where not public._kl_agent_gate_only()), mine as materialized (select array(select public._kl_agent_mine()) ids)
  select d.id, t.id, d.booking_id, d.bl_id, case when d.bl_id is null then 'TDR' else 'BL' end, d.file_name, t.sent_at, d.tenant_id, d.storage_path
    from me join public.kl_tdrs t on t.agent_id = me.a and t.replaced_at is null and t.tenant_id = public.auth_tenant_id() join public.kl_tdr_docs d on d.tdr_id = t.id cross join mine
   where case when d.bl_id is null then not exists (select 1 from jsonb_array_elements(t.rows) r where not ((r ->> 'booking_id')::uuid = any (mine.ids)))
         else d.booking_id = any (mine.ids) and exists (select 1 from public.bls l where l.id = d.bl_id and l.booking_id = d.booking_id and l.status in ('Issued', 'Released'))
              and not exists (select 1 from public.bl_amendments x where x.bl_id = d.bl_id and (x.status = 'Approved' or x.status = 'Reissued' and x.reissued_at > t.sent_at)) end $$;
create or replace function public.kl_agent_tdrs() returns jsonb language plpgsql stable security definer set search_path to 'public' set jit to 'off' as $$
declare v_agent uuid := public._kl_agent_need();
begin
  if public._kl_agent_gate_only() then raise exception 'Your login is for gate moves only. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  return (with mine as materialized (select array(select public._kl_agent_mine()) ids), docs as materialized (select * from public._kl_agent_docs())
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'vessel', t.vessel, 'voyage', t.voyage, 'pol', t.pol, 'pod', t.pod, 'sailed_on', t.sailed_on, 'version', t.version, 'sent_at', t.sent_at, 'rows', x.rows, 'bls', x.bls, 'boxes', x.boxes,
        'doc_id', (select d.id from docs d where d.tdr_id = t.id and d.kind = 'TDR')) order by t.sailed_on desc, t.sent_at desc), '[]')
      from public.kl_tdrs t cross join mine
      cross join lateral (select jsonb_agg(jsonb_build_object('ref', r ->> 'ref', 'bl_no', case when r ->> 'bl_status' in ('Issued', 'Released') then r ->> 'bl_no' end, 'boxes', (r ->> 'boxes')::int, 'box_text', r ->> 'box_text', 'follows', coalesce((r ->> 'held')::boolean, false),
            'doc_id', (select d.id from docs d where d.tdr_id = t.id and d.bl_id = (r ->> 'bl_id')::uuid)) order by n) rows, count(r ->> 'bl_id')::int bls, coalesce(sum((r ->> 'boxes')::int), 0)::int boxes
          from jsonb_array_elements(t.rows) with ordinality z(r, n) where (r ->> 'booking_id')::uuid = any (mine.ids)) x
     where t.agent_id = v_agent and t.tenant_id = public.auth_tenant_id() and t.replaced_at is null and x.rows is not null);
end $$;

-- staff open what was sent
drop policy if exists "agent tdr read nvocc" on storage.objects;
create policy "agent tdr read nvocc" on storage.objects for select to authenticated using (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'agent-tdr' and (select public.is_staff()) and (select public.can_read_nvocc()));

revoke all on function public._kl_agent_need(), public._kl_tdr_held(uuid), public._kl_agent_gate_only(), public._kl_agent_tell_staff(text, text, text, boolean), public._kl_box_text(uuid, uuid, text[]), public._kl_tdr_rows(uuid, date, jsonb), public._kl_tdr_stamp(jsonb, date),
  public._kl_tdr_calls(uuid, date, jsonb), public._kl_agent_docs() from public, anon, authenticated;
do $g$ declare s text; begin
  foreach s in array array['kl_tdr_list(date)', 'kl_tdr_send(uuid,jsonb,jsonb,text)', 'kl_agent_tdrs()'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated', s);
  end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (3842, '(done)', 'select 1');
notify pgrst, 'reload schema';
