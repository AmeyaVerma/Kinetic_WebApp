-- 4050 (Siddharth, 29 Dec 2026): a booking that is on a debit note to an agent is not offered again when the next debit note to that agent is made (RKS and Kinetic).
-- The list says which note each shipment is on, and the database refuses it on a second one. Cancelling the note frees its shipments.
-- Counted per House BL: with several BLs on a booking the others can still be chosen. A booking noted before it had an HBL counts whole.
-- Notes already made are not changed. After 4047. Undo: 4050_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4050) then raise exception '4050 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4047) then raise exception 'Run 4047 first. Nothing was changed.'; end if;
end $g$;

-- the standing debit note of this agent that a shipment is on, or null
create function public._agent_note_of(p_tenant uuid, p_kind text, p_agent uuid, p_booking uuid, p_id uuid, p_hbl text) returns text language sql stable security definer set search_path to 'public' as $f$
  select n.invoice_no from public.agent_debit_notes n cross join lateral jsonb_array_elements(case when jsonb_typeof(n.bls) = 'array' then n.bls else '[]'::jsonb end) e
   where n.tenant_id = p_tenant and n.kind = p_kind and n.agent_id = p_agent and n.status <> 'Cancelled' and e ->> 'booking_id' = p_booking::text
     and (e ->> 'id' in (p_id::text, p_booking::text) or e ->> 'hbl' = p_hbl)
   order by n.created_at limit 1
$f$;
revoke all on function public._agent_note_of(uuid, text, uuid, uuid, uuid, text) from public, anon, authenticated;

do $x$ declare r record; d text; begin
  for r in select * from (values
    (1, 'public.agent_debit_note_bls(text,uuid)', $a$jsonb_agg(to_jsonb(x) order by$a$, $b$jsonb_agg(to_jsonb(x) || jsonb_build_object('on_note', public._agent_note_of(v_t, p_kind, p_agent, x.booking_id, x.id, x.hbl)) order by$b$),
    (2, 'public.agent_debit_note_make(jsonb)', $a$    v_bk := case when cardinality(v_bks) = 1 then v_bks[1] end;$a$, $b$    select k.ref, public._agent_note_of(v_t, v_kind, v_agent, k.booking_id, k.id, k.hbl) as no into o from public._agent_note_bls(v_t, v_kind, v_agent) k
     where k.id::text in (select x from jsonb_array_elements_text(p -> 'bls') x) and public._agent_note_of(v_t, v_kind, v_agent, k.booking_id, k.id, k.hbl) is not null order by k.ref limit 1;
    if found then raise exception '% is already on debit note %. Cancel that one first to use it again.', o.ref, o.no using errcode = 'check_violation'; end if;
    v_bk := case when cardinality(v_bks) = 1 then v_bks[1] end;$b$)) v(n, s, a, b) order by n
  loop
    d := pg_get_functiondef(r.s::regprocedure);
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4050: % has changed.', r.s; end if;
    insert into public._functions_before (migration, signature, body) values (4050, r.s, d);
    execute replace(d, r.a, r.b);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4050, '(done)', 'select 1');
notify pgrst, 'reload schema';
