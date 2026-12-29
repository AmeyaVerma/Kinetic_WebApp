-- 4043 (Siddharth, 29 Dec 2026: "Allow me to make debit notes without a tax invoice for an agent too, to set off our soa"):
-- a debit note to an agent, made from Invoicing without a tax invoice. It is one line on that agent's SOA of the chosen month (RKS and Kinetic freight:
-- soa_agent_extras; Kinetic NVOCC: kl_settlement_lines), so it is set off against what we owe the agent. The month's own debit note leaves it out: never billed twice.
-- Admins only, like the SOA itself. Numbers run in the same series as the SOA debit notes. Undo: 4043_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4043) then raise exception '4043 has already been run. Nothing was changed.'; end if; end $g$;

create table public.agent_debit_notes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), kind text not null check (kind in ('freight', 'nvocc')),
  agent_id uuid not null references public.agents(id) on delete restrict, month date not null check (month = date_trunc('month', month)::date),
  invoice_no text not null, invoice_date date not null, bill_to_name text not null, bill_to_address text, bill_to_country text not null, lut_number text not null default '',
  currency text not null, amount numeric not null check (amount > 0), fx_rate numeric, amount_inr numeric, amount_in_words text, lines jsonb not null, issuer jsonb,
  status text not null default 'Raised' check (status in ('Raised', 'Cancelled')), created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  cancelled_by_name text, cancelled_at timestamptz, cancel_reason text, unique (tenant_id, invoice_no));
create index agent_debit_notes_agent on public.agent_debit_notes (agent_id, month);
alter table public.agent_debit_notes enable row level security;
revoke all on public.agent_debit_notes from public, anon, authenticated;
grant select on public.agent_debit_notes to authenticated;
create policy "agent debit notes admin read" on public.agent_debit_notes for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_company_admin((select public.auth_tenant_id()))));
create trigger agent_debit_notes_audit after insert or update or delete on public.agent_debit_notes for each row execute function public.audit_row_change();

alter table public.soa_agent_extras add column debit_note_id uuid references public.agent_debit_notes(id) on delete restrict;
alter table public.kl_settlement_lines add column debit_note_id uuid references public.agent_debit_notes(id) on delete restrict;
create index soa_agent_extras_debit_note on public.soa_agent_extras (debit_note_id) where debit_note_id is not null;
create index kl_settlement_lines_debit_note on public.kl_settlement_lines (debit_note_id) where debit_note_id is not null;

-- the line of a debit note changes only with the debit note itself
create function public.tg_agent_note_line() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; k text;
begin
  if coalesce(current_setting('app.agent_note', true), '') = '1' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'INSERT' then
    if new.debit_note_id is not null then raise exception 'Make the debit note from Invoicing.' using errcode = 'restrict_violation'; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.debit_note_id is null and new.debit_note_id is not null then raise exception 'Make the debit note from Invoicing.' using errcode = 'restrict_violation'; end if;
  if old.debit_note_id is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' then
    foreach k in array array['debit_note_id', 'agent_id', 'month', 'kind', 'currency', 'amount', 'narration', 'ff_shipment_id', 'settlement_id', 'booking_id', 'what', 'agent_collected', 'kinetic_due', 'agent_due', 'removed'] loop
      if n -> k is distinct from o -> k then
        raise exception 'This line is debit note %. Cancel the debit note instead.', (select d.invoice_no from public.agent_debit_notes d where d.id = old.debit_note_id) using errcode = 'restrict_violation';
      end if;
    end loop;
    return new;
  end if;
  raise exception 'This line is debit note %. Cancel the debit note instead.', (select d.invoice_no from public.agent_debit_notes d where d.id = old.debit_note_id) using errcode = 'restrict_violation';
end $f$;
create trigger a_agent_note_line before insert or update or delete on public.soa_agent_extras for each row execute function public.tg_agent_note_line();
create trigger a_agent_note_line before insert or update or delete on public.kl_settlement_lines for each row execute function public.tg_agent_note_line();
revoke all on function public.tg_agent_note_line() from public, anon, authenticated;

-- what stands in the way of a note for this agent and month, asked before anything is typed
create function public.agent_debit_note_check(p_kind text, p_agent uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := case when p_kind = 'nvocc' then public.kl_agency_admin() else public._rks_soa_admin() end; v_m date := date_trunc('month', p_month)::date; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_miss text[]; v_st text; v_cur text := 'USD'; v_id uuid;
begin
  if p_kind not in ('freight', 'nvocc') then raise exception 'Choose freight or NVOCC.' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.agents a where a.id = p_agent and a.tenant_id = v_t) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  v_miss := case when p_kind = 'nvocc' then public._kl_note_missing(p_agent) else public._rks_soa_missing(v_t, p_agent, v_today) end;
  if public._soa_own_port_agent(v_t, p_agent) then v_miss := v_miss || 'This agent is at one of our own ports. We are the agent there, so there is no SOA.'::text; end if;
  if v_m is null or v_m > v_today then v_miss := v_miss || 'That month has not started yet.'::text; end if;
  if p_kind = 'nvocc' then
    select s.id, s.status, s.currency into v_id, v_st, v_cur from public.kl_settlements s where s.tenant_id = v_t and s.agent_id = p_agent and s.month = v_m;
    if v_id is null then
      select a.currency into v_cur from public.kl_agency_agreements a where a.tenant_id = v_t and a.agent_id = p_agent and a.status in ('active', 'terminated')
         and a.valid_from <= (v_m + interval '1 month - 1 day')::date and (a.valid_to is null or a.valid_to >= v_m) order by a.valid_from desc limit 1;
    end if;
    if v_st <> 'draft' then v_miss := v_miss || ('The SOA of ' || to_char(v_m, 'FMMonth YYYY') || ' is already with the agent. Choose a later month.'); end if;
  else
    select s.id, s.status into v_id, v_st from public.soa_months s where s.tenant_id = v_t and s.agent_id = p_agent and s.month = v_m;
    if v_st in ('Finalised', 'Completed') then v_miss := v_miss || ('The SOA of ' || to_char(v_m, 'FMMonth YYYY') || ' is already approved. Choose a later month, or reopen it first.'); end if;
  end if;
  return jsonb_build_object('missing', to_jsonb(v_miss), 'currency', coalesce(v_cur, 'USD'), 'soa_id', v_id);
end $f$;

create function public.agent_debit_note_make(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare v_kind text := p ->> 'kind'; v_t uuid := case when p ->> 'kind' = 'nvocc' then public.kl_agency_admin() else public._rks_soa_admin() end;
        v_id uuid := coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid()); v_agent uuid := (p ->> 'agent_id')::uuid; v_m date := date_trunc('month', (p ->> 'month')::date)::date; v_bk uuid := nullif(p ->> 'booking_id', '')::uuid;
        v_d date := (now() at time zone 'Asia/Kolkata')::date; v_c jsonb; v_lines jsonb; v_amt numeric; v_ref text; v_bl text; v_side text; v_soa uuid; v_no text; v_rate numeric; v_what text; v_cur text; v_iss jsonb := public._agent_papers_issuer(); a record; o record;
begin
  perform pg_advisory_xact_lock(hashtextextended('agent_debit_note:' || v_agent, 0));
  select n.id, n.invoice_no, n.tenant_id into o from public.agent_debit_notes n where n.id = v_id;      -- the same press sent twice makes one note
  if found then if o.tenant_id <> v_t then raise exception 'That debit note does not exist.'; end if; return jsonb_build_object('id', o.id, 'invoice_no', o.invoice_no); end if;
  v_c := public.agent_debit_note_check(v_kind, v_agent, v_m);
  if jsonb_array_length(v_c -> 'missing') > 0 then raise exception 'The debit note cannot be made yet. %', (select string_agg(x, ' ') from jsonb_array_elements_text(v_c -> 'missing') x) using errcode = 'restrict_violation'; end if;
  if v_bk is not null then
    if v_kind = 'nvocc' then
      select b.booking_ref, b.direction, (select string_agg(nullif(trim(l.bl_number), ''), ', ' order by l.bl_number) from public.bls l where l.booking_id = b.id and lower(l.role) = 'house' and l.cancelled_at is null)
        into v_ref, v_side, v_bl from public.bookings b where b.id = v_bk and b.tenant_id = v_t and b.module = 'nvocc';
    else select s.ref, coalesce(nullif(trim(s.hbl_no), ''), nullif(trim(s.mbl_no), '')) into v_ref, v_bl from public.ff_shipments s where s.id = v_bk and s.tenant_id = v_t and s.deleted_at is null; end if;
    if v_ref is null then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  end if;
  if jsonb_typeof(p -> 'lines') is distinct from 'array' or jsonb_array_length(p -> 'lines') = 0 then raise exception 'Type what the debit note is for.' using errcode = 'check_violation'; end if;
  if jsonb_array_length(p -> 'lines') > 30 then raise exception 'A debit note takes up to 30 lines.' using errcode = 'check_violation'; end if;
  if exists (select 1 from jsonb_array_elements(p -> 'lines') l where coalesce(trim(l ->> 'what'), '') = '') then raise exception 'Every line needs what it is for.' using errcode = 'check_violation'; end if;
  if exists (select 1 from jsonb_array_elements(p -> 'lines') l where not coalesce(round((l ->> 'amount')::numeric, 2) > 0, false)) then raise exception 'Every line needs an amount more than zero.' using errcode = 'check_violation'; end if;
  select jsonb_agg(jsonb_build_object('what', left(trim(l.j ->> 'what'), 200), 'ref', v_ref, 'bl', v_bl, 'amount', round((l.j ->> 'amount')::numeric, 2)) order by l.n), sum(round((l.j ->> 'amount')::numeric, 2)), left(string_agg(trim(l.j ->> 'what'), ', ' order by l.n), 300)
    into v_lines, v_amt, v_what from jsonb_array_elements(p -> 'lines') with ordinality l(j, n);
  v_cur := v_c ->> 'currency';
  if v_kind = 'freight' then select f.rate_inr into v_rate from public.fx_rates f where f.tenant_id = v_t and f.currency = 'USD' and f.rate_date = v_d and f.rate_inr > 0 limit 1; end if;
  select coalesce(nullif(trim(x.legal_name), ''), case when v_kind = 'freight' then nullif(trim(q.legal_name), '') end, x.name) as name, coalesce(nullif(trim(x.country), ''), nullif(trim(q.country), '')) as country,
         coalesce(nullif(trim(concat_ws(', ', nullif(trim(x.address), ''), nullif(trim(x.city), ''))), ''), nullif(trim(q.address_raw), ''), nullif(trim(concat_ws(', ', nullif(trim(q.address_line), ''), nullif(trim(q.city), ''))), '')) as address
    into a from public.agents x left join public.parties q on q.id = x.party_id where x.id = v_agent;
  -- the statement it goes on is opened by itself when it is not there yet
  if v_kind = 'nvocc' then
    v_soa := public.kl_settlement_open(v_agent, v_m);
    perform 1 from public.kl_settlements s where s.id = v_soa and s.status = 'draft' for update;
  else
    v_soa := public.soa_open(v_agent, v_m);
    perform 1 from public.soa_months s where s.id = v_soa and s.status not in ('Finalised', 'Completed') for update;
  end if;
  if not found then raise exception 'The SOA of that month was closed just now. Choose a later month.' using errcode = 'restrict_violation'; end if;
  v_no := case when v_kind = 'nvocc' then 'KD' when public.is_rks_tenant(v_t) then 'RB' else 'KRB' end || public.fy_code() || '-'
       || lpad(public.next_document_number(case when v_kind = 'nvocc' then 'kl_agent_note' when public.is_rks_tenant(v_t) then 'rks_rebate' else 'kl_rebate' end, public.fy_code())::text, 4, '0');
  insert into public.agent_debit_notes (id, tenant_id, kind, agent_id, month, invoice_no, invoice_date, bill_to_name, bill_to_address, bill_to_country, lut_number, currency, amount, fx_rate, amount_inr, amount_in_words, lines, issuer, created_by_name)
  values (v_id, v_t, v_kind, v_agent, v_m, v_no, v_d, a.name, a.address, a.country, case when v_iss is null then coalesce((select trim(c.lut_number) from public.company_settings c where c.tenant_id = v_t), '') else '' end,
          v_cur, v_amt, v_rate, round(v_amt * v_rate, 2), public.amount_in_words(v_amt, v_cur), v_lines, v_iss, (select q.name from public.profiles q where q.id = auth.uid()));
  perform set_config('app.agent_note', '1', true);
  if v_kind = 'nvocc' then
    insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, kinetic_due, edited, debit_note_id)
    values (v_t, v_soa, v_bk, 'manual', coalesce(v_side, 'Import'), 'Debit note', 'Debit note ' || v_no || ': ' || v_what, v_amt, true, v_id);
  else
    insert into public.soa_agent_extras (tenant_id, agent_id, month, kind, ff_shipment_id, narration, currency, amount, asked_on, debit_note_id)
    values (v_t, v_agent, v_m, 'Extra charge', v_bk, 'Debit note ' || v_no || ': ' || v_what, 'USD', v_amt, v_d, v_id);
  end if;
  perform set_config('app.agent_note', '', true);
  return jsonb_build_object('id', v_id, 'invoice_no', v_no, 'amount', v_amt, 'currency', v_cur, 'soa_id', v_soa);
end $f$;

create function public.agent_debit_note_cancel(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $f$
declare n public.agent_debit_notes%rowtype; v_t uuid;
begin
  select * into n from public.agent_debit_notes where id = p_id and tenant_id = public.auth_tenant_id() for update;
  v_t := case when n.kind = 'nvocc' then public.kl_agency_admin() else public._rks_soa_admin() end;
  if n.id is null then raise exception 'That debit note does not exist.' using errcode = 'no_data_found'; end if;
  if n.status <> 'Raised' then raise exception 'That debit note is already cancelled.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for cancelling this debit note.' using errcode = 'check_violation'; end if;
  if n.kind = 'nvocc' and exists (select 1 from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id where l.debit_note_id = n.id and s.status not in ('draft', 'sent')) then
    raise exception 'The SOA of % is finalised with this debit note on it. Correct it on a later month instead.', to_char(n.month, 'FMMonth YYYY') using errcode = 'restrict_violation'; end if;
  if n.kind = 'freight' and exists (select 1 from public.soa_months s where s.tenant_id = v_t and s.agent_id = n.agent_id and s.month = n.month and s.status in ('Finalised', 'Completed')) then
    raise exception 'The SOA of % is approved with this debit note on it. Reopen the SOA first.', to_char(n.month, 'FMMonth YYYY') using errcode = 'restrict_violation'; end if;
  perform set_config('app.agent_note', '1', true);
  delete from public.soa_agent_extras where debit_note_id = n.id;
  update public.kl_settlement_lines set removed = true where debit_note_id = n.id;
  perform set_config('app.agent_note', '', true);
  update public.agent_debit_notes set status = 'Cancelled', cancel_reason = trim(p_reason), cancelled_at = now(), cancelled_by_name = (select q.name from public.profiles q where q.id = auth.uid()) where id = n.id;
end $f$;
revoke all on function public.agent_debit_note_check(text, uuid, date), public.agent_debit_note_make(jsonb), public.agent_debit_note_cancel(uuid, text) from public, anon;
grant execute on function public.agent_debit_note_check(text, uuid, date), public.agent_debit_note_make(jsonb), public.agent_debit_note_cancel(uuid, text) to authenticated;

-- the SOA counts the note, and the month's own debit note leaves it out
do $x$ declare r record; d text; k text := null; begin
  for r in select * from (values
    (1, 'public._rks_soa_build(uuid,uuid,date)', $a$'paper_name', e.paper_name) as j$a$, $b$'paper_name', e.paper_name, 'note_id', e.debit_note_id) as j$b$),
    (2, 'public._rks_soa_build(uuid,uuid,date)', $a$from jsonb_array_elements(v_ch) c), 0));$a$, $b$from jsonb_array_elements(v_ch) c), 0), 'noted', coalesce((select sum((c ->> 'amount')::numeric) from jsonb_array_elements(v_ch) c where c ->> 'note_id' is not null), 0));$b$),
    (3, 'public._rks_soa_build(uuid,uuid,date)', $a$'to_invoice', round((v_t ->> 'rebate')::numeric + (v_t ->> 'charges')::numeric, 2)$a$, $b$'to_invoice', round((v_t ->> 'rebate')::numeric + (v_t ->> 'charges')::numeric - (v_t ->> 'noted')::numeric, 2)$b$),
    (4, 'public.rks_soa_raise_rebate_invoice(uuid)', $a$jsonb_array_elements(m.sheet_snapshot -> 'charges') c) l$a$, $b$jsonb_array_elements(m.sheet_snapshot -> 'charges') c where c ->> 'note_id' is null) l$b$),
    (5, 'public.soa_finalise(uuid,boolean)', $a$v_coll := (v_sheet -> 'totals' ->> 'to_invoice')::numeric;$a$, $b$v_coll := (v_sheet -> 'totals' ->> 'to_invoice')::numeric + coalesce((v_sheet -> 'totals' ->> 'noted')::numeric, 0);$b$),
    (6, 'public.soa_finalise(uuid,boolean)', $a$i.amount <> v_coll$a$, $b$i.amount <> (v_sheet -> 'totals' ->> 'to_invoice')::numeric$b$),
    (7, 'public.kl_agent_note_raise(uuid)', $a$not l.removed and l.kinetic_due > 0;$a$, $b$not l.removed and l.kinetic_due > 0 and l.debit_note_id is null;$b$),
    (8, 'public.kl_agent_note_state(uuid)', $a$l.settlement_id = s.id and not l.removed)$a$, $b$l.settlement_id = s.id and not l.removed and l.debit_note_id is null)$b$),
    (9, 'public.kl_settlement_sheet(uuid)', $a$'edited', l.edited or l.event_key is null,$a$, $b$'edited', l.edited or l.event_key is null, 'note_id', l.debit_note_id,$b$)) v(n, s, a, b) order by n
  loop
    d := pg_get_functiondef(r.s::regprocedure);
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4043: % has changed (part %).', r.s, r.n; end if;
    if k is distinct from r.s then insert into public._functions_before (migration, signature, body) values (4043, r.s, d); k := r.s; end if;
    execute replace(d, r.a, r.b);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4043, '(done)', 'select 1');
notify pgrst, 'reload schema';
