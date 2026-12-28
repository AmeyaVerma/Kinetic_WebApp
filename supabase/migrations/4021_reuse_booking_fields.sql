-- 4021 (Siddharth, 28 Dec 2026, on RKSF2627000063: "Unknown booking field: terminal."): Reuse booking at RKS refused three fields its own form sends, so no booking could be reused.
-- Net weight and POD ETD are now accepted, and Terminal too, for pages opened before the new website (the field itself is gone from the form).
-- Kinetic does not reuse numbers (3525); Fedrex does not use this. Undo: 4021_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4021) then raise exception '4021 has already been run. Nothing was changed.'; end if; end $g$;
do $x$ declare d text; s text := 'public._booking_reuse_apply(uuid,jsonb,text,text,timestamptz,uuid,boolean)'; a text := '''gross_weight_kg'',''volume_m3'''; begin
  d := pg_get_functiondef(s::regprocedure);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4021: % has changed.', s; end if;
  insert into public._functions_before (migration, signature, body) values (4021, s, d);
  execute replace(d, a, '''gross_weight_kg'',''net_weight_kg'',''pod_etd'',''terminal'',''volume_m3''');
end $x$;
insert into public._functions_before (migration, signature, body) values (4021, '(done)', 'select 1');
notify pgrst, 'reload schema';
