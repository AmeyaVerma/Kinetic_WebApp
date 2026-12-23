-- Siddharth, 23 Dec: "Keep the KYC block unless its approved by admin, user can resend request to admins".
create table if not exists public.kyc_override_requests (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), party_id uuid not null references public.parties(id) on delete cascade,
  reason text not null, status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  requested_by uuid not null, requested_by_name text not null, requested_at timestamptz not null default now(), last_sent_at timestamptz not null default now(), times_sent int not null default 1,
  decided_by_name text, decided_at timestamptz, decide_note text);
create unique index if not exists kyc_override_requests_one_pending on public.kyc_override_requests (tenant_id, party_id) where status = 'Pending';
alter table public.kyc_override_requests enable row level security;
revoke all on public.kyc_override_requests from public, anon, authenticated;

/* Staff ask the Admins to let a party past the KYC block. While one is waiting, asking again sends it again. */
create or replace function public.kyc_override_ask(p_party uuid, p_reason text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); g record; r public.kyc_override_requests%rowtype; v_me text; v_again boolean := false;
begin
  if auth.uid() is null or public.portal_kind() is not null or not exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = v_t) then
    raise exception 'You cannot ask for this.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.parties where id = p_party and tenant_id = v_t) then raise exception 'That party was not found.' using errcode = 'no_data_found'; end if;
  select * into g from public.party_kyc_gate_row(p_party);
  if not coalesce(g.blocked, false) then raise exception 'This party is not blocked. Close this and open it again.' using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(name), ''), email) into v_me from public.profiles where id = auth.uid();
  select * into r from public.kyc_override_requests where tenant_id = v_t and party_id = p_party and status = 'Pending' for update;
  if found then
    if r.last_sent_at > now() - interval '5 minutes' then raise exception 'It was sent less than 5 minutes ago. Wait a little before sending it again.' using errcode = 'restrict_violation'; end if;
    update public.kyc_override_requests set last_sent_at = now(), times_sent = times_sent + 1, reason = coalesce(nullif(left(btrim(p_reason), 500), ''), reason) where id = r.id returning * into r;
    v_again := true;
  else
    if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason first.' using errcode = 'check_violation'; end if;
    insert into public.kyc_override_requests (tenant_id, party_id, reason, requested_by, requested_by_name) values (v_t, p_party, left(btrim(p_reason), 500), auth.uid(), coalesce(v_me, 'Staff')) returning * into r;
  end if;
  perform public.notify_admins(v_t, 'approval_waiting', case when v_again then 'Reminder: KYC approval for ' else 'KYC approval for ' end || coalesce(g.party_name, 'a customer'),
    coalesce(v_me, 'Staff') || ' asks to go ahead without full KYC · ' || r.reason, '/invoice-approvals');
  return case when v_again then 'Sent to the admins again.' else 'Sent to the admins.' end;
end $$;

/* Any Admin. Approving is the ordinary 30 days (1510); the trigger below closes the request. */
create or replace function public.kyc_override_decide(p_id uuid, p_ok boolean, p_note text default null) returns text
language plpgsql security definer set search_path to 'public' as $$
declare r public.kyc_override_requests%rowtype; v_me text; v_name text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can decide this.' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.kyc_override_requests where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if r.status <> 'Pending' then raise exception 'Already % by %.', lower(r.status), coalesce(r.decided_by_name, 'an Admin') using errcode = 'restrict_violation'; end if;
  if p_ok then
    perform public.kyc_override_grant(r.party_id, r.reason || ' (asked by ' || r.requested_by_name || ')');
    return 'Approved for 30 days.';
  end if;
  select coalesce(nullif(btrim(name), ''), email) into v_me from public.profiles where id = auth.uid();
  select coalesce(nullif(btrim(display_name), ''), legal_name) into v_name from public.parties where id = r.party_id;
  update public.kyc_override_requests set status = 'Rejected', decided_by_name = coalesce(v_me, 'Admin'), decided_at = now(), decide_note = nullif(left(btrim(coalesce(p_note, '')), 500), '') where id = r.id;
  perform public.notify_user(r.tenant_id, r.requested_by, 'request_decided', 'KYC approval rejected: ' || coalesce(v_name, 'customer'), coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Upload the missing KYC papers to go ahead.'), '/customers/' || r.party_id || '?tab=compliance');
  return 'Rejected.';
end $$;

/* An Admin allowing the party, from the request or straight on the block, answers whoever asked. */
create or replace function public.tg_kyc_override_answers() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record; v_name text;
begin
  select coalesce(nullif(btrim(display_name), ''), legal_name) into v_name from public.parties where id = new.party_id;
  for r in update public.kyc_override_requests set status = 'Approved', decided_by_name = new.granted_by_name, decided_at = now() where tenant_id = new.tenant_id and party_id = new.party_id and status = 'Pending' returning requested_by loop
    perform public.notify_user(new.tenant_id, r.requested_by, 'request_decided', 'KYC approved for 30 days: ' || coalesce(v_name, 'customer'), 'You can go ahead with the invoice. The KYC papers are still needed.', '/accounts');
  end loop;
  return null;
end $$;
create trigger kyc_overrides_answer_request after insert on public.kyc_overrides for each row execute function public.tg_kyc_override_answers();

/* The last request on a party, for the line under the block. */
create or replace function public.kyc_override_request_for(p_party uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', r.id, 'status', r.status, 'reason', r.reason, 'by', r.requested_by_name, 'at', r.last_sent_at, 'decided_by', r.decided_by_name, 'decided_at', r.decided_at, 'note', r.decide_note)
    from public.kyc_override_requests r where r.party_id = p_party and r.tenant_id = public.auth_tenant_id() and public.portal_kind() is null order by r.requested_at desc limit 1
$$;

create or replace function public.kyc_override_requests_waiting() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case when public.is_admin() then coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'party_id', r.party_id, 'party', g.party_name, 'status', g.status, 'missing', g.missing, 'reason', r.reason, 'by', r.requested_by_name, 'at', r.last_sent_at, 'times', r.times_sent) order by r.requested_at), '[]'::jsonb) else '[]'::jsonb end
    from public.kyc_override_requests r cross join lateral public.party_kyc_gate_row(r.party_id) g where r.tenant_id = public.auth_tenant_id() and r.status = 'Pending'
$$;

revoke all on function public.kyc_override_ask(uuid, text), public.kyc_override_decide(uuid, boolean, text), public.kyc_override_request_for(uuid), public.kyc_override_requests_waiting(), public.tg_kyc_override_answers() from public, anon;
grant execute on function public.kyc_override_ask(uuid, text), public.kyc_override_decide(uuid, boolean, text), public.kyc_override_request_for(uuid), public.kyc_override_requests_waiting() to authenticated;

do $t$
declare sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_p uuid; v_id uuid; v_p2 uuid; e text; inv jsonb;
begin
  begin
    update public.profiles set active_tenant_id = t where id in (sid, sud);
    select party_id into v_p from public.invoices where tenant_id = t and invoice_no = 'PF2627-0014' limit 1;
    inv := jsonb_build_object('doc_type', 'sales', 'party_id', v_p, 'invoice_date', current_date, 'currency', 'INR', 'lines', jsonb_build_array(jsonb_build_object('particulars', 'Test', 'qty', 1, 'rate', 100, 'currency', 'INR', 'gst_rate', 18)));
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    begin perform public.save_invoice(inv); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like '%is blocked: KYC%' then raise exception 'K1 %', e; end if;
    begin perform public.kyc_override_ask(v_p, ' '); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'Write the reason%' then raise exception 'K2 %', e; end if;
    if public.kyc_override_ask(v_p, 'Papers promised by Monday') <> 'Sent to the admins.' then raise exception 'K3'; end if;
    begin perform public.kyc_override_ask(v_p, null); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'It was sent less%' then raise exception 'K4 %', e; end if;
    update public.kyc_override_requests set last_sent_at = now() - interval '1 hour' where party_id = v_p;
    if public.kyc_override_ask(v_p, null) <> 'Sent to the admins again.' then raise exception 'K5'; end if;
    select id into v_id from public.kyc_override_requests where party_id = v_p;
    begin perform public.kyc_override_decide(v_id, true); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'Only an Admin%' then raise exception 'K6 %', e; end if;
    if public.kyc_override_requests_waiting() <> '[]'::jsonb then raise exception 'K7'; end if;
    begin perform public.save_invoice(inv); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like '%is blocked: KYC%' then raise exception 'K8 %', e; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', sid, 'role', 'authenticated')::text, true);
    if not exists (select 1 from public.notifications where user_id = sid and type = 'approval_waiting' and title like 'Reminder: KYC approval%' and created_at >= now()) then raise exception 'K9'; end if;
    if jsonb_array_length(public.kyc_override_requests_waiting()) <> 1 then raise exception 'K10'; end if;
    perform public.kyc_override_decide(v_id, false, 'Get the PAN first');
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    if public.kyc_override_request_for(v_p) ->> 'note' <> 'Get the PAN first' then raise exception 'K11'; end if;
    begin perform public.save_invoice(inv); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like '%is blocked: KYC%' then raise exception 'K12 %', e; end if;
    perform public.kyc_override_ask(v_p, 'PAN is in now');
    perform set_config('request.jwt.claims', json_build_object('sub', sid, 'role', 'authenticated')::text, true);
    select id into v_id from public.kyc_override_requests where party_id = v_p and status = 'Pending';
    perform public.kyc_override_decide(v_id, true);
    if (select status from public.kyc_override_requests where id = v_id) <> 'Approved' then raise exception 'K13'; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    v_p2 := public.save_invoice(inv); if v_p2 is null then raise exception 'K14'; end if;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
