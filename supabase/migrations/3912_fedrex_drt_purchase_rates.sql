-- A second run stops here and changes nothing; 3912_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3912 and signature = '(done)') then raise exception '3912 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3912 (DRT's rate sheet, 28 Dec 2026): a purchase rate can be for one kind of job order (DPD, Non-DPD) and for a weight slab (rail freight: above ton_from, up to and with ton_to).
-- The charges DRT bills are put in the charge master, for purchase bills only. "Ceiling" was a misreading of "Sling" on the MSWC paper. The rates themselves are not in this file: the repository is public.
insert into public._functions_before (migration, signature, body) values (3912, 'public.cfs_save_buy_tariff(jsonb, jsonb)', pg_get_functiondef('public.cfs_save_buy_tariff(jsonb, jsonb)'::regprocedure));

alter table public.cfs_buy_rates add column jo_type text, add column ton_from numeric, add column ton_to numeric,
  add constraint cfs_buy_rates_jo_type_check check (jo_type is null or jo_type in ('DPD', 'Non-DPD', 'Enbloc')),
  add constraint cfs_buy_rates_ton_check check ((ton_from is null or ton_from >= 0) and (ton_to is null or ton_to > coalesce(ton_from, 0)) and (kind = 'charge' or (jo_type is null and ton_from is null and ton_to is null)));

do $x$ declare e text[]; d text; s regprocedure := 'public.cfs_save_buy_tariff(jsonb, jsonb)'; begin
  d := pg_get_functiondef(s);
  foreach e slice 1 in array array[
    array[$a$day_from, day_to, rate20, rate40, sort)$a$, $b$day_from, day_to, rate20, rate40, sort, jo_type, ton_from, ton_to)$b$],
    array[$a$(x->>'rate40')::numeric, n::int
$a$, $b$(x->>'rate40')::numeric, n::int, nullif(x->>'jo_type', ''), (x->>'ton_from')::numeric, (x->>'ton_to')::numeric
$b$]] loop
    if length(d) - length(replace(d, e[1], '')) <> length(e[1]) then raise exception '3912: % is not as expected near: %', s, left(e[1], 60); end if;
    d := replace(d, e[1], e[2]);
  end loop;
  execute d;
end $x$;

insert into public.cfs_charges (tenant_id, code, name, group_name, uom, sort, applies_to)
select t.id, v.code, v.name, 'CFS purchase', v.uom, v.sort, 'purchase' from public.tenants t, (values
  ('buy_port_tpt', 'PORT TRANSPORTATION, WITHOUT SCANNING', 'NOS', 307), ('buy_port_tpt_scan', 'PORT TRANSPORTATION, WITH SCANNING', 'NOS', 308),
  ('buy_rail_in', 'RAIL FREIGHT, JNPT TO D NODE', 'NOS', 309), ('buy_rail_out', 'RAIL FREIGHT, D NODE TO JNPT', 'NOS', 310),
  ('buy_scan_rail_d1', 'SCANNING CHARGES, ARRIVED BY RAIL, D1', 'NOS', 311), ('buy_scan_rail_d2', 'SCANNING CHARGES, ARRIVED BY RAIL, D2', 'NOS', 312),
  ('buy_seal_cut', 'SEAL CUTTING CHARGES', 'NOS', 313), ('buy_rework_below50', 'REWORKING CHARGES (BELOW 50%)', 'NOS', 314), ('buy_rework_above50', 'REWORKING CHARGES (ABOVE 50%)', 'NOS', 315)) v(code, name, uom, sort)
where public.is_fedrex_tenant(t.id) on conflict (tenant_id, code) do update set active = true;

do $n$ declare r record; begin
  for r in select id, name from public.cfs_charges where code = 'buy_ceiling' and name = 'CEILING CHARGES, LIFT ON / LIFT OFF' loop
    insert into public._functions_before (migration, signature, body) values (3912, '(charge ' || r.id || ')', format('update public.cfs_charges set name = %L where id = %L', r.name, r.id));
    update public.cfs_charges set name = 'SLING CHARGES, LIFT ON / LIFT OFF' where id = r.id;
  end loop;
  for r in select id, label from public.cfs_buy_rates where charge_code = 'buy_ceiling' and label = 'Ceiling charges, lift on / lift off' loop
    insert into public._functions_before (migration, signature, body) values (3912, '(rate ' || r.id || ')', format('update public.cfs_buy_rates set label = %L where id = %L', r.label, r.id));
    update public.cfs_buy_rates set label = 'Sling charges, lift on / lift off' where id = r.id;
  end loop;
end $n$;
insert into public._functions_before (migration, signature, body) values (3912, '(done)', 'select 1');
notify pgrst, 'reload schema';
