-- Undo 3653: the customer summary has freight bookings only.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3653 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_customer_summary_rows();
delete from public._functions_before where migration = 3653;
notify pgrst, 'reload schema';
