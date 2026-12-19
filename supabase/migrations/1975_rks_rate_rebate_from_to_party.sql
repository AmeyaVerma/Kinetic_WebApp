-- 1975 (19 Dec 2026, Ameya): "in the buy sell payable to line and rebate option ... add 'rebate' option, inside which it will be
-- 'from/to' and option to choose anyone from the parties master", everywhere those lines exist; rebates stay hidden from staff.
--
-- What changes
--  * ff_agent_rates gets rebate_direction ('from' = we receive the rebate, 'to' = we pay it) and rebate_party_id (any party in
--    the parties master). Existing rows become 'from' with no party, which means "the booking's agent": exactly how they read today.
--    Nothing is lost or rewritten. ff_agent_rates is already Admin only (policies "agent rates read" + rks_money_admin_only), so the
--    two new columns are Admin only on the server too.
--  * Profit stays Sell − Buy everywhere (rule since 1164/1243). The rebate reaches GP through the typed Buy:
--      From: Buy should equal Payable to line − Rebate (the rebate lowers our cost; as today).
--      To:   Buy should equal Payable to line + Rebate (the rebate we pay out is part of our cost).
--    So the profit engine, statements and SOA keep their profit maths unchanged.
--  * The agent's SOA, debit note, statements and agent reports only count a rebate the agent owes us: direction 'from' and the party
--    is blank or the agent's own party (agent_side_rebate). A rebate to someone, or from another party, is not put on the agent.
--  * Profit engine lines (_fin_lines): est_rebate is now the rebate received (From); a new kind est_rebate_to carries the rebate paid
--    (To). The Rebates report (fin_rebates) lists both; its columns are unchanged, the screen reads the direction and party itself.
--  * save_agent_rates takes rebate_direction and rebate_party_id per row (rows without the keys keep theirs); the audit records both.

alter table public.ff_agent_rates
  add column if not exists rebate_direction text not null default 'from',
  add column if not exists rebate_party_id uuid references public.parties(id) on delete set null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ff_agent_rates_rebate_direction_chk') then
    alter table public.ff_agent_rates add constraint ff_agent_rates_rebate_direction_chk check (rebate_direction in ('from', 'to'));
  end if;
end $$;

create index if not exists ff_agent_rates_rebate_party_idx on public.ff_agent_rates (rebate_party_id) where rebate_party_id is not null;

comment on column public.ff_agent_rates.rebate_direction is '1975: from = the rebate is received from rebate_party_id (blank = the booking''s agent); to = the rebate is paid to rebate_party_id.';
comment on column public.ff_agent_rates.rebate_party_id is '1975: party of the rebate, any party in the master. Blank on a From rebate = the booking''s agent.';

-- The part of a rebate the booking's agent owes us: From, and the party blank or the agent's own party.
create or replace function public.agent_side_rebate(p_ship uuid, p_rebate numeric, p_dir text, p_party uuid)
returns numeric language sql stable set search_path to 'public' as $$
  select case when coalesce(p_dir, 'from') = 'to' then 0::numeric
              when p_party is null then coalesce(p_rebate, 0)
              when exists (select 1 from public.ff_shipments s join public.agents a on a.id = s.agent_ref
                            where s.id = p_ship and a.party_id = p_party) then coalesce(p_rebate, 0)
              else 0::numeric end
$$;
revoke all on function public.agent_side_rebate(uuid, numeric, text, uuid) from public, anon;
grant execute on function public.agent_side_rebate(uuid, numeric, text, uuid) to authenticated;

-- Patch live functions in place: each replacement must match exactly the expected number of times, or the whole migration stops.
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '1975: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;

-- agent SOA (booking rows and the debit note line): only the agent's own rebate
select pg_temp.patch_fn('public.agent_soa_month(uuid,date)',
  'public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate)',
  'public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, public.agent_side_rebate(r.ff_shipment_id, r.rebate_rate, r.rebate_direction, r.rebate_party_id))', 1);

-- agent statements and agent reports (_stmt_fig feeds _stmt_rows, statement_finalise, agent_report_money)
select pg_temp.patch_fn('public._stmt_fig(uuid)',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, r.rebate_rate)',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, public.agent_side_rebate(p_ship, r.rebate_rate, r.rebate_direction, r.rebate_party_id))', 2);
select pg_temp.patch_fn('public.statement_booking_view(uuid)',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, r.rebate_rate)',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, public.agent_side_rebate(p_ship, r.rebate_rate, r.rebate_direction, r.rebate_party_id))', 1);

-- profit engine lines: est_rebate = received (From), est_rebate_to = paid (To); the To line only on To rows
select pg_temp.patch_fn('public._fin_lines(uuid[])',
  $o$('est_rebate', case when b.prepaid then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end)) k(kind, amount)$o$,
  $n$('est_rebate', case when b.prepaid or r.rebate_direction = 'to' then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end),
        ('est_rebate_to', case when b.prepaid then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end)) k(kind, amount)$n$, 1);
select pg_temp.patch_fn('public._fin_lines(uuid[])',
  E'     where q.n > 0),',
  E'     where q.n > 0 and (k.kind <> ''est_rebate_to'' or r.rebate_direction = ''to'')),', 1);

-- Rebates report: both directions (the screen shows which, from ff_agent_rates)
select pg_temp.patch_fn('public._fin_core_fin_rebates(text,date,date)',
  $o$y.kind in ('est_paid', 'est_buy', 'est_rebate')$o$, $n$y.kind in ('est_paid', 'est_buy', 'est_rebate', 'est_rebate_to')$n$, 1);
select pg_temp.patch_fn('public._fin_core_fin_rebates(text,date,date)',
  $o$l.kind = 'est_rebate'$o$, $n$l.kind in ('est_rebate', 'est_rebate_to')$n$, 4);

-- audit: direction and party changes
select pg_temp.patch_fn('public.audit_agent_rates()',
  E'    if new.currency is distinct from old.currency then',
  E'    if new.rebate_direction is distinct from old.rebate_direction then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, ''Rebate direction'', old.rebate_direction, new.rebate_direction); end if;\n' ||
  E'    if new.rebate_party_id is distinct from old.rebate_party_id then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, ''Rebate party'', coalesce((select coalesce(p.display_name, p.legal_name) from public.parties p where p.id = old.rebate_party_id), case when old.rebate_party_id is null then ''Agent'' end), coalesce((select coalesce(p.display_name, p.legal_name) from public.parties p where p.id = new.rebate_party_id), case when new.rebate_party_id is null then ''Agent'' end)); end if;\n' ||
  E'    if new.currency is distinct from old.currency then', 1);

-- save: direction and party per row, checked before anything is written
select pg_temp.patch_fn('public.save_agent_rates(uuid,jsonb,text)',
  E'  select max(updated_at)::text into v_cur from public.ff_agent_rates where ff_shipment_id = p_ship;',
  E'  -- 1975: rebate direction and party are checked first\n' ||
  E'  if exists (select 1 from jsonb_array_elements(coalesce(p_rows, ''[]''::jsonb)) e where e ? ''rebate_direction'' and coalesce(e->>''rebate_direction'', '''') not in (''from'', ''to'')) then\n' ||
  E'    raise exception ''Rebate must be From or To.'' using errcode = ''check_violation''; end if;\n' ||
  E'  if exists (select 1 from jsonb_array_elements(coalesce(p_rows, ''[]''::jsonb)) e where nullif(e->>''rebate_party_id'', '''') is not null\n' ||
  E'               and not exists (select 1 from public.parties p where p.id::text = e->>''rebate_party_id'' and p.tenant_id = v_t)) then\n' ||
  E'    raise exception ''Pick the rebate party from the parties master.'' using errcode = ''check_violation''; end if;\n' ||
  E'  select max(updated_at)::text into v_cur from public.ff_agent_rates where ff_shipment_id = p_ship;', 1);
select pg_temp.patch_fn('public.save_agent_rates(uuid,jsonb,text)',
  E'   where a.ff_shipment_id = p_ship and a.container_type = x.t and a.line_paid_rate is distinct from x.paid;',
  E'   where a.ff_shipment_id = p_ship and a.container_type = x.t and a.line_paid_rate is distinct from x.paid;\n' ||
  E'  -- 1975: rebate direction and party as sent (rows without the keys keep theirs; a blank party on From = the booking''s agent)\n' ||
  E'  update public.ff_agent_rates a\n' ||
  E'     set rebate_direction = x.dir, rebate_party_id = x.party, updated_at = now()\n' ||
  E'    from (select nullif(trim(e->>''container_type''), '''') as t, coalesce(e->>''rebate_direction'', ''from'') as dir, nullif(e->>''rebate_party_id'', '''')::uuid as party\n' ||
  E'            from jsonb_array_elements(coalesce(p_rows, ''[]''::jsonb)) e where e ? ''rebate_direction'') x\n' ||
  E'   where a.ff_shipment_id = p_ship and a.container_type = x.t and (a.rebate_direction, a.rebate_party_id) is distinct from (x.dir, x.party);', 1);
