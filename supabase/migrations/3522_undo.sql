-- Undo 3522: a Kinetic freight DO goes out with no payment check again, and only RKS asks for the yes to a credit note. Undo 3523 first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.tg_rks_credit_note_tell()', $a$public._release_to_go(a.ff_shipment_id, a.booking_id)$a$, $b$public._rks_do_to_go(a.ff_shipment_id)$b$],
    array['public.tg_rks_credit_note_tell()', $a$public._do_rules(new.tenant_id)$a$, $b$public.is_rks_tenant(new.tenant_id)$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$public._rks_note_open(n.id) and public._release_to_go(a.ff_shipment_id, a.booking_id)$a$, $b$public._rks_note_open(n.id) and public._rks_do_to_go(a.ff_shipment_id)$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$left join public.ff_shipments s on s.id = a.ff_shipment_id left join public.bookings nb on nb.id = a.booking_id and a.ff_shipment_id is null and nb.module = 'nvocc'
$a$, $b$left join public.ff_shipments s on s.id = a.ff_shipment_id
$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$'holds', public._release_to_go(a.ff_shipment_id, a.booking_id)$a$, $b$'holds', public._rks_do_to_go(a.ff_shipment_id)$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$'booking', coalesce(s.ref, nb.booking_ref), 'nvocc', nb.id is not null,$a$, $b$'booking', s.ref,$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$not public._do_rules(v_t)$a$, $b$not public.is_rks_tenant(v_t)$b$],
    array['public.rks_credit_note_say_yes(uuid,boolean)', $a$not public._do_rules(n.tenant_id)$a$, $b$not public.is_rks_tenant(n.tenant_id)$b$],
    array['public.tick_ff_step(uuid,uuid,date,text)', $a$if v_inv and public._do_rules(s.tenant_id)$a$, $b$if v_inv and public.is_rks_tenant(s.tenant_id)$b$],
    array['public.override_release(uuid,uuid,text)', $a$if p_ff is not null and public._do_rules(public.auth_tenant_id())$a$, $b$if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id())$b$],
    array['public.release_blocked_reason(uuid,uuid)', $a$if p_ff is not null and public._do_rules(public.auth_tenant_id())$a$, $b$if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id())$b$],
    array['public.guard_ff_do_release()', $a$public._do_rules(new.tenant_id)$a$, $b$public.is_rks_tenant(new.tenant_id)$b$],
    array['public.ff_do_payment_guard()', $a$if public._do_rules(new.tenant_id) and not public.is_admin()$a$, $b$if public._rks_tenant(new.tenant_id) and not public.is_admin()$b$],
    array['public._rks_do_block_reason(uuid)', $a$  if public.kl_tenant(v_t) then -- 3522: Kinetic, the agent collected it
    if exists (select 1 from public.ff_shipments s where s.id = p_ff and s.booking_type = 'Import' and public._freight_terms(s.hbl_freight_terms) = 'Prepaid')
       and not exists (select 1 from public.kl_agent_collections a where a.ff_shipment_id = p_ff and a.undone_at is null) then
      v := v || 'The House BL is Prepaid, so the agent collects the freight. The agent''s confirmation of collection is not marked yet.'::text;
    end if;
    if exists (select 1 from public.ff_shipments s where s.id = p_ff and s.booking_type = 'Import' and public._freight_terms(s.hbl_freight_terms) is null) then
      v := v || 'The House BL is not marked Prepaid or Collect on the booking.'::text;
    end if;
  elsif 'prepaid' = any (m) then v$a$, $b$  if 'prepaid' = any (m) then v$b$],
    array['public._rks_do_block_reason(uuid)', $a$not public._do_rules(v_t)$a$, $b$not public._rks_tenant(v_t)$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3522: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public._release_to_go(uuid, uuid);
drop function if exists public._do_rules(uuid);
delete from public._functions_before where migration = 3522 and signature = '(done)';
