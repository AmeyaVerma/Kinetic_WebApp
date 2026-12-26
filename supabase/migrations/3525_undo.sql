-- Undo 3525: a Kinetic House BL number can be typed twice again, and a Kinetic freight booking can be reused.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists ad_kl_numbers_once on public.bookings;
drop trigger if exists zz_kl_numbers_once on public.bls;
drop trigger if exists ad_kl_numbers_once on public.ff_shipments;
drop function if exists public.tg_kl_numbers_once();
drop function if exists public._kl_hbl_used_on(uuid, text[], uuid, uuid);
drop function if exists public._no_list(text);
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.booking_reuse_blockers(uuid)', $a$  if public.kl_tenant(s.tenant_id) then return array['A Kinetic booking number is never used again.']; end if; -- 3525
  if s.closed_at is not null then r := r || array['The booking is closed.']; end if;
$a$, $b$  if s.closed_at is not null then r := r || array['The booking is closed.']; end if;
$b$],
    array['public.reuse_booking(uuid,jsonb,text)', $a$  if public.kl_tenant(s.tenant_id) then raise exception 'A Kinetic booking number is never used again. Put this booking on hold and make a new one.' using errcode = 'restrict_violation'; end if; -- 3525
  if not public.acc_gate('rb.reuse.use', false) then$a$, $b$  if not public.acc_gate('rb.reuse.use', false) then$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3525: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
delete from public._functions_before where migration = 3525 and signature = '(done)';
