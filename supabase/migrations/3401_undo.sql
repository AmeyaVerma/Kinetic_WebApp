-- Undo 3401.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3401 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3401;
drop function if exists public.ff_cert_freight(uuid);
drop function if exists public.party_zoho_same_gstin(uuid);
