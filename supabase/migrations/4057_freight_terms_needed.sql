-- 4057 · A new freight booking needs its MBL and HBL freight terms (Siddharth, 30 Dec: "mandatory to put in when you place a new booking, otherwise the booking can't go through"). RKS and Kinetic.
-- The MBL decides the shipment: MBL Prepaid = Prepaid shipment (whatever the HBL says), MBL Collect = Collect. That is how booking_prepaid already reads it; nothing changes there.
-- Bookings already made are not touched, and any other edit on them saves as before. RELEASE ORDER: the website first, then this file, so nobody has a form without the HBL box.
-- Undo: 4057_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4057 and signature = '(done)') then raise exception '4057 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4057, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
create function public._ff_terms_missing(p_row jsonb) returns text language sql immutable set search_path = '' as $f$
  select nullif(concat_ws(' and ', case when coalesce(p_row ->> 'mbl_freight_terms', '') not in ('Prepaid', 'Collect') then 'MBL freight terms' end,
    case when coalesce(p_row ->> 'hbl_freight_terms', '') not in ('Prepaid', 'Collect') and coalesce(p_row ->> 'is_consol_parent', '') <> 'true' then 'HBL freight terms' end), '') $f$; -- the HBLs of a consolidation are its own bookings'
revoke all on function public._ff_terms_missing(jsonb) from public, anon;
grant execute on function public._ff_terms_missing(jsonb) to authenticated; -- rks_new_booking runs as the person
select pg_temp.swap('public.rks_new_booking(jsonb,jsonb)', $o$  v_n := coalesce(jsonb_array_length(p_more -> 'containers'), 0);$o$,
$n$  if public._ff_terms_missing(p_row) is not null then raise exception 'Choose the %: Prepaid or Collect.', public._ff_terms_missing(p_row) using errcode = 'check_violation'; end if; -- 4057
  v_n := coalesce(jsonb_array_length(p_more -> 'containers'), 0);$n$);
select pg_temp.swap('public.reuse_booking(uuid,jsonb,text)', $o$  blockers := public.booking_reuse_blockers(p_id);$o$,
$n$  if public._ff_terms_missing(p_new) is not null then raise exception 'Choose the %: Prepaid or Collect.', public._ff_terms_missing(p_new) using errcode = 'check_violation'; end if; -- 4057
  blockers := public.booking_reuse_blockers(p_id);$n$);
insert into public._functions_before (migration, signature, body) values (4057, '(done)', 'select 1');
notify pgrst, 'reload schema';
