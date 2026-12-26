-- A second run stops here and changes nothing; 3751_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3751 and signature = '(done)') then raise exception '3751 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3751 (last join, 26 Dec): a Kinetic booking that was closed without its invoice said "Nothing. This booking is closed." on its own page, while the list of Accounts still asked for the invoice.
--   Now the page reads the answer of that same list (_kl_unbilled, 3647 and 3734) and says the same. Freight and NVOCC bookings. The new field stands only on a closed booking that is on the list.
--   RKS: every answer as before. Nothing is closed, opened or invoiced by this file.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

-- {} or {"to_invoice": {"part": "freight" | "local" | "both", "proforma": true | false}}
create or replace function public._kl_to_invoice(p_tenant uuid, p_booking uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((select jsonb_build_object('to_invoice', jsonb_build_object('part', u.missing_part, 'proforma', u.proforma)) from public._kl_unbilled(p_tenant) u where u.booking_id = p_booking limit 1), '{}') $$;
revoke all on function public._kl_to_invoice(uuid, uuid) from public, anon, authenticated;

select pg_temp.swaps(3751, 'public.rks_booking_glance(uuid)',
  $a$|| case when x.ac then '{"freight_missing": false}'::jsonb else '{}'::jsonb end$a$,
  $b$|| case when x.ac then '{"freight_missing": false}'::jsonb else '{}'::jsonb end
             || case when s.closed_at is not null and (s.reopen_until is null or s.reopen_until < now()) then public._kl_to_invoice(v_t, p_ff) else '{}'::jsonb end$b$);
select pg_temp.swaps(3751, 'public.kl_booking_glance(uuid)',
  $a$'admin', public.is_admin());$a$, $b$'admin', public.is_admin()) || case when s.closed then public._kl_to_invoice(v_t, p_booking) else '{}'::jsonb end;$b$);

insert into public._functions_before (migration, signature, body) values (3751, '(done)', 'select 1');
notify pgrst, 'reload schema';
