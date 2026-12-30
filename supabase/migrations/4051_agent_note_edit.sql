-- 4051 (Siddharth, 29 Dec 2026: "let me edit the debit note for agent"): a debit note to an agent can be corrected: its shipments, lines and amounts (RKS and Kinetic).
-- Number, date, agent, SOA month and the USD rate stay. The line on the SOA changes with it. Only while that SOA is open, as for making one, and by Admins only.
-- Everything a new note is checked for is checked again: the same function does both. Who changed it and when is kept on the note; the audit log has the old text.
-- After 4050. Undo: 4051_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4051) then raise exception '4051 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4050) then raise exception 'Run 4050 first. Nothing was changed.'; end if;
end $g$;

alter table public.agent_debit_notes add column edited_at timestamptz, add column edited_by_name text;

do $x$ declare r record; d text; m text := 'public.agent_debit_note_make(jsonb)'; o text := 'public._agent_note_of(uuid,text,uuid,uuid,uuid,text)'; begin
  -- the note that is being corrected does not stand in its own way
  d := pg_get_functiondef(o::regprocedure);
  insert into public._functions_before (migration, signature, body) values (4051, o, d);
  drop function public._agent_note_of(uuid, text, uuid, uuid, uuid, text);
  if position('p_hbl text)' in d) = 0 or position($a$n.status <> 'Cancelled'$a$ in d) = 0 then raise exception '4051: % has changed.', o; end if;
  execute replace(replace(d, 'p_hbl text)', 'p_hbl text, p_not uuid default null)'), $a$n.status <> 'Cancelled'$a$, $b$n.status <> 'Cancelled' and n.id is distinct from p_not$b$);
  revoke all on function public._agent_note_of(uuid, text, uuid, uuid, uuid, text, uuid) from public, anon, authenticated;

  d := pg_get_functiondef(m::regprocedure);
  insert into public._functions_before (migration, signature, body) values (4051, m, d);
  for r in select * from (values
    (1, 1, $a$v_bks uuid[]; a record;$a$, $b$v_bks uuid[]; v_e public.agent_debit_notes%rowtype; v_edit boolean := coalesce((p ->> 'edit')::boolean, false); a record;$b$),
    (2, 1, $a$  select n.id, n.invoice_no, n.tenant_id into o from$a$, $b$  if v_edit then
    select * into v_e from public.agent_debit_notes n where n.id = v_id and n.tenant_id = v_t and n.kind = v_kind and n.agent_id = v_agent and n.month = v_m for update;
    if not found then raise exception 'That debit note does not exist.' using errcode = 'no_data_found'; end if;
    if v_e.status <> 'Raised' then raise exception '% is cancelled, so it cannot be changed.', v_e.invoice_no using errcode = 'restrict_violation'; end if;
    if v_e.edited_at is distinct from nullif(p ->> 'seen', '')::timestamptz then raise exception '% was changed by % after you opened it. Close this and open it again.', v_e.invoice_no, coalesce(v_e.edited_by_name, 'somebody') using errcode = 'restrict_violation'; end if;
  end if;
  select n.id, n.invoice_no, n.tenant_id into o from$b$),
    (3, 1, $a$  if found then if o.tenant_id <> v_t$a$, $b$  if found and not v_edit then if o.tenant_id <> v_t$b$),
    (4, 2, $a$public._agent_note_of(v_t, v_kind, v_agent, k.booking_id, k.id, k.hbl)$a$, $b$public._agent_note_of(v_t, v_kind, v_agent, k.booking_id, k.id, k.hbl, v_e.id)$b$),
    (5, 1, $a$  v_no := case when v_kind = 'nvocc'$a$, $b$  if v_edit then
    if v_e.lines is not distinct from v_lines and v_e.bls is not distinct from v_bls then return jsonb_build_object('id', v_id, 'invoice_no', v_e.invoice_no, 'amount', v_e.amount, 'currency', v_e.currency, 'soa_id', v_soa); end if;
    if v_cur <> v_e.currency then raise exception 'The SOA is in % now and % is in %. Cancel it and make a new one.', v_cur, v_e.invoice_no, v_e.currency using errcode = 'restrict_violation'; end if;
    update public.agent_debit_notes n set bill_to_name = a.name, bill_to_address = a.address, bill_to_country = a.country, amount = v_amt, amount_inr = round(v_amt * n.fx_rate, 2), amount_in_words = public.amount_in_words(v_amt, v_cur),
           lines = v_lines, bls = v_bls, issuer = v_iss, edited_at = clock_timestamp(), edited_by_name = (select q.name from public.profiles q where q.id = auth.uid()) where n.id = v_id;
    v_what := 'Debit note ' || v_e.invoice_no || ': ' || v_what;
    perform set_config('app.agent_note', '1', true);
    if v_kind = 'nvocc' then update public.kl_settlement_lines l set booking_id = v_bk, side = coalesce(v_side, 'Import'), what = v_what, kinetic_due = v_amt where l.debit_note_id = v_id and l.settlement_id = v_soa and not coalesce(l.removed, false);
    else update public.soa_agent_extras x set ff_shipment_id = v_bk, narration = v_what, amount = v_amt where x.debit_note_id = v_id; end if;
    if not found then raise exception 'The line of % is not on the SOA any more. Cancel it and make a new one.', v_e.invoice_no using errcode = 'restrict_violation'; end if;
    perform set_config('app.agent_note', '', true);
    return jsonb_build_object('id', v_id, 'invoice_no', v_e.invoice_no, 'amount', v_amt, 'currency', v_cur, 'soa_id', v_soa);
  end if;
  v_no := case when v_kind = 'nvocc'$b$)) v(n, times, a, b) order by n
  loop
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.times then raise exception '4051: % has changed (part %).', m, r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $x$;

-- corrects one; agent, month and kind are the note's own
create function public.agent_debit_note_edit(p_id uuid, p_seen text, p_bls jsonb, p_lines jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare n public.agent_debit_notes%rowtype;
begin
  select * into n from public.agent_debit_notes where id = p_id and tenant_id = public.auth_tenant_id();
  if n.id is null or not public.is_company_admin(n.tenant_id) then raise exception 'That debit note does not exist.' using errcode = 'no_data_found'; end if;
  return public.agent_debit_note_make(jsonb_build_object('edit', true, 'id', n.id, 'seen', p_seen, 'kind', n.kind, 'agent_id', n.agent_id, 'month', n.month, 'bls', p_bls, 'lines', p_lines));
end $f$;
revoke all on function public.agent_debit_note_edit(uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.agent_debit_note_edit(uuid, text, jsonb, jsonb) to authenticated;
insert into public._functions_before (migration, signature, body) values (4051, '(done)', 'select 1');
notify pgrst, 'reload schema';
