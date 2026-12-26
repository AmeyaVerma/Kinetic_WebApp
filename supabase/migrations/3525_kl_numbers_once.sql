-- A second run stops here and changes nothing; 3525_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3525 and signature = '(done)') then raise exception '3525 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3525 (F60, D16). Kinetic numbers are given once.
--  * A House BL number that was ever used, on a BL, on an NVOCC booking or on a freight booking of Kinetic, open or closed, is refused on another booking.
--  * The line's MBL number is refused while another open NVOCC booking has it; a closed or cancelled one does not hold it. An Admin may use it twice (one MBL over two bookings).
--  * "Reuse booking" is closed for Kinetic freight, because it gives a used booking number to a new job. Booking numbers were already unique, and a booking is never deleted.
-- Only a number that is typed or changed now is checked. RKS and Fedrex: nothing changes.

create or replace function public._no_list(p text) returns text[] language sql immutable set search_path to 'public' as $$
  select array(select distinct x from unnest(regexp_split_to_array(upper(coalesce(p, '')), '[,;&\n\r]')) y cross join lateral (select regexp_replace(y, '\s', '', 'g') x) z where length(x) >= 4) $$;
revoke all on function public._no_list(text) from public, anon, authenticated;

create or replace function public._kl_hbl_used_on(p_tenant uuid, p_nos text[], p_booking uuid, p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select x.ref from (
    select b.booking_ref ref from public.bookings b where b.tenant_id = p_tenant and b.module = 'nvocc' and b.id is distinct from p_booking and not coalesce(b.is_test, false) and public._no_list(b.hbl_no) && p_nos
    union all select b.booking_ref from public.bls l join public.bookings b on b.id = l.booking_id where l.tenant_id = p_tenant and l.role = 'House' and l.booking_id is distinct from p_booking and public._no_list(l.bl_number) && p_nos
    union all select f.ref from public.ff_shipments f where f.tenant_id = p_tenant and f.id is distinct from p_ff and not coalesce(f.is_test, false) and public._no_list(f.hbl_no) && p_nos) x limit 1 $$;
revoke all on function public._kl_hbl_used_on(uuid, text[], uuid, uuid) from public, anon, authenticated;

create or replace function public.tg_kl_numbers_once() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_n text[]; v_o text; v_new jsonb := to_jsonb(new); v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; v_bk uuid; v_ff uuid;
begin
  if not public.kl_tenant(new.tenant_id) or coalesce((v_new ->> 'is_test')::boolean, false) then return new; end if;
  if tg_table_name = 'bookings' then v_bk := new.id; elsif tg_table_name = 'bls' then v_bk := (v_new ->> 'booking_id')::uuid; else v_ff := new.id; end if;
  v_n := public._no_list(case when tg_table_name = 'bls' then v_new ->> 'bl_number' else v_new ->> 'hbl_no' end);
  if tg_op = 'UPDATE' and v_new ->> 'role' is not distinct from v_old ->> 'role' then v_n := array(select unnest(v_n) except select unnest(public._no_list(case when tg_table_name = 'bls' then v_old ->> 'bl_number' else v_old ->> 'hbl_no' end))); end if;
  if cardinality(v_n) > 0 then perform pg_advisory_xact_lock(hashtextextended('kl_numbers:' || new.tenant_id::text, 0)); end if; -- two people typing the same number at once
  if cardinality(v_n) > 0 and (tg_table_name <> 'bls' or v_new ->> 'role' = 'House') then
    v_o := public._kl_hbl_used_on(new.tenant_id, v_n, v_bk, v_ff);
    if v_o is not null then raise exception 'House BL number % is already used on %. A House BL number is never used twice, also after a booking is closed.', array_to_string(v_n, ', '), v_o using errcode = 'unique_violation'; end if;
  end if;
  if tg_table_name = 'bookings' and not public.is_admin() then
    v_n := public._no_list(v_new ->> 'mbl_no');
    if tg_op = 'UPDATE' then v_n := array(select unnest(v_n) except select unnest(public._no_list(v_old ->> 'mbl_no'))); end if;
    if cardinality(v_n) > 0 then
      select b.booking_ref into v_o from public.bookings b where b.tenant_id = new.tenant_id and b.module = 'nvocc' and b.id <> new.id and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false)
         and public._no_list(b.mbl_no) && v_n and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null) order by b.booking_ref limit 1;
      if v_o is not null then raise exception 'MBL number % is already on the open booking %. If one MBL covers both, an Admin can enter it.', array_to_string(v_n, ', '), v_o using errcode = 'unique_violation'; end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.tg_kl_numbers_once() from public, anon, authenticated;
drop trigger if exists ad_kl_numbers_once on public.bookings;
create trigger ad_kl_numbers_once before insert or update of hbl_no, mbl_no on public.bookings for each row when (new.module = 'nvocc') execute function public.tg_kl_numbers_once();
drop trigger if exists zz_kl_numbers_once on public.bls;
create trigger zz_kl_numbers_once before insert or update of bl_number, role on public.bls for each row execute function public.tg_kl_numbers_once();
drop trigger if exists ad_kl_numbers_once on public.ff_shipments;
create trigger ad_kl_numbers_once before insert or update of hbl_no on public.ff_shipments for each row execute function public.tg_kl_numbers_once();
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.reuse_booking(uuid,jsonb,text)', $a$  if not public.acc_gate('rb.reuse.use', false) then$a$, $b$  if public.kl_tenant(s.tenant_id) then raise exception 'A Kinetic booking number is never used again. Put this booking on hold and make a new one.' using errcode = 'restrict_violation'; end if; -- 3525
  if not public.acc_gate('rb.reuse.use', false) then$b$],
    array['public.booking_reuse_blockers(uuid)', $a$  if s.closed_at is not null then r := r || array['The booking is closed.']; end if;
$a$, $b$  if public.kl_tenant(s.tenant_id) then return array['A Kinetic booking number is never used again.']; end if; -- 3525
  if s.closed_at is not null then r := r || array['The booking is closed.']; end if;
$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3525: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

insert into public._functions_before (migration, signature, body) values (3525, '(done)', 'select 1');
