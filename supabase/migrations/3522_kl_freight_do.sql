-- A second run stops here and changes nothing; 3522_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3522 and signature = '(done)') then raise exception '3522 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3522 (F6, F23, F24, F78, F122, D2). Kinetic FREIGHT imports: "DO release to CHA" waits as at RKS (3321): the freight and the local invoice are made, everything is paid, a credit note has an
-- Admin's yes, "Not applicable" is for an Admin, and the older second button is closed. One difference, by the owner's decision: on a Prepaid House BL the agent raised the freight, so the DO
-- waits for the agent's confirmation of collection (3521) in place of an Admin each time.
-- The credit note yes also covers NVOCC bookings: their House BL and DO. RKS and Fedrex: nothing changes.

create or replace function public._do_rules(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public._rks_tenant(p_tenant) or public.kl_tenant(p_tenant) $$;
comment on function public._do_rules(uuid) is '3522: the DO release rule of a freight booking is on for this company (RKS, Kinetic)';
revoke all on function public._do_rules(uuid) from public, anon, authenticated;

-- a booking whose release is still ahead: the DO of a freight import, or the House BL or DO of an NVOCC booking
create or replace function public._release_to_go(p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select case when p_ff is not null then public._rks_do_to_go(p_ff) else exists (select 1 from public.bookings b where b.id = p_booking and b.module = 'nvocc' and public.kl_tenant(b.tenant_id) and not coalesce(b.cancelled, false)
     and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)
     and case when b.direction = 'Import' then not exists (select 1 from public.kl_delivery_orders d where d.booking_id = b.id and d.voided_at is null)
              else not exists (select 1 from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status = 'Released') end) end $$;
revoke all on function public._release_to_go(uuid, uuid) from public, anon, authenticated;
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._rks_do_block_reason(uuid)', $a$not public._rks_tenant(v_t)$a$, $b$not public._do_rules(v_t)$b$],
    array['public._rks_do_block_reason(uuid)', $a$  if 'prepaid' = any (m) then v$a$, $b$  if public.kl_tenant(v_t) then -- 3522: Kinetic, the agent collected it
    if exists (select 1 from public.ff_shipments s where s.id = p_ff and s.booking_type = 'Import' and public._freight_terms(s.hbl_freight_terms) = 'Prepaid')
       and not exists (select 1 from public.kl_agent_collections a where a.ff_shipment_id = p_ff and a.undone_at is null) then
      v := v || 'The House BL is Prepaid, so the agent collects the freight. The agent''s confirmation of collection is not marked yet.'::text;
    end if;
    if exists (select 1 from public.ff_shipments s where s.id = p_ff and s.booking_type = 'Import' and public._freight_terms(s.hbl_freight_terms) is null) then
      v := v || 'The House BL is not marked Prepaid or Collect on the booking.'::text;
    end if;
  elsif 'prepaid' = any (m) then v$b$],
    array['public.ff_do_payment_guard()', $a$if public._rks_tenant(new.tenant_id) and not public.is_admin()$a$, $b$if public._do_rules(new.tenant_id) and not public.is_admin()$b$],
    array['public.guard_ff_do_release()', $a$public.is_rks_tenant(new.tenant_id)$a$, $b$public._do_rules(new.tenant_id)$b$],
    array['public.release_blocked_reason(uuid,uuid)', $a$if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id())$a$, $b$if p_ff is not null and public._do_rules(public.auth_tenant_id())$b$],
    array['public.override_release(uuid,uuid,text)', $a$if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id())$a$, $b$if p_ff is not null and public._do_rules(public.auth_tenant_id())$b$],
    array['public.tick_ff_step(uuid,uuid,date,text)', $a$if v_inv and public.is_rks_tenant(s.tenant_id)$a$, $b$if v_inv and public._do_rules(s.tenant_id)$b$],
    array['public.rks_credit_note_say_yes(uuid,boolean)', $a$not public.is_rks_tenant(n.tenant_id)$a$, $b$not public._do_rules(n.tenant_id)$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$not public.is_rks_tenant(v_t)$a$, $b$not public._do_rules(v_t)$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$'booking', s.ref,$a$, $b$'booking', coalesce(s.ref, nb.booking_ref), 'nvocc', nb.id is not null,$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$'holds', public._rks_do_to_go(a.ff_shipment_id)$a$, $b$'holds', public._release_to_go(a.ff_shipment_id, a.booking_id)$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$left join public.ff_shipments s on s.id = a.ff_shipment_id
$a$, $b$left join public.ff_shipments s on s.id = a.ff_shipment_id left join public.bookings nb on nb.id = a.booking_id and a.ff_shipment_id is null and nb.module = 'nvocc'
$b$],
    array['public.rks_credit_notes_for_do(uuid)', $a$public._rks_note_open(n.id) and public._rks_do_to_go(a.ff_shipment_id)$a$, $b$public._rks_note_open(n.id) and public._release_to_go(a.ff_shipment_id, a.booking_id)$b$],
    array['public.tg_rks_credit_note_tell()', $a$public.is_rks_tenant(new.tenant_id)$a$, $b$public._do_rules(new.tenant_id)$b$],
    array['public.tg_rks_credit_note_tell()', $a$public._rks_do_to_go(a.ff_shipment_id)$a$, $b$public._release_to_go(a.ff_shipment_id, a.booking_id)$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3522: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

insert into public._functions_before (migration, signature, body) values (3522, '(done)', 'select 1');
