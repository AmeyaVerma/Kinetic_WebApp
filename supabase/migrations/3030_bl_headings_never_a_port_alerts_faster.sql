/* 24 Dec: (1) the BL checker filled FPOD on RKSF2627000033 with a printed heading ("other than the Port of Discharge."). The reader is fixed; the database refuses it too, whichever version of the reader sends it.
   (2) rks_alerts reads the ETA changes once instead of once per booking. Same rows. */
create or replace function public._bl_heading(p text) returns boolean language sql immutable set search_path to 'public' as $$
  select coalesce(p, '') ~* '\mOTHER THAN\M|\mPLACE OF (FINAL )?(DELIVERY|RECEIPT)\M|\mPORT OF (LOADING|DISCHARGE)\M|\mCOMBINED TRANS|\mON[- ]CARRIERS?\M|\mSEE CLAUSE|\mINSERT NAME\M|^\s*X{4,}\s*$|DESCRIPTION OF (GOODS|PACKAGES)|^\s*(TARE|GROSS WEIGHT|NET WEIGHT|OFFICE)\s*$'
$$;
revoke execute on function public._bl_heading(text) from public, anon;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.bl_sync_apply(uuid,jsonb,text,uuid,uuid,jsonb,jsonb)', '    cur := v_row ->> k;', '    if k in (''port_of_loading'', ''destination'', ''fpod'', ''vessel_name'') and public._bl_heading(v) then v_refused := v_refused || jsonb_build_object(k, ''a printed heading, not a value''); continue; end if;
    cur := v_row ->> k;');
select pg_temp.swap('public.bl_use_value(uuid,text,text,text,uuid)', '  select name into v_me from public.profiles where id = auth.uid();', '  if p_field in (''port_of_loading'', ''destination'', ''fpod'', ''vessel_name'') and public._bl_heading(v_val) then raise exception ''That is a printed heading on the BL, not a value.'' using errcode = ''restrict_violation''; end if;
  select name into v_me from public.profiles where id = auth.uid();');

create temp table t_al on commit drop as select * from public.rks_alerts() limit 0;
do $$ declare v uuid; begin select active_tenant_id into v from public.profiles where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; perform set_config('app.keep_ten', coalesce(v::text, ''), true);
  update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
  perform set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true); perform set_config('app.auth_tenant_c', '', true); insert into t_al select * from public.rks_alerts(); end $$;
select pg_temp.swap('public.rks_alerts()', 'from public.audit_log a join public.ff_shipments f on f.id = a.record_id
     where v_ops and a.tenant_id = v_ten', 'from (select l.* from public.audit_log l where l.tenant_id = v_ten and l.table_name = ''ff_shipments'' and l.action = ''UPDATE'' and l.changed_at > now() - interval ''3 days''
              and (l.old_data ->> ''eta'') is distinct from (l.new_data ->> ''eta'') and (l.old_data ->> ''eta'') is not null offset 0) a join public.ff_shipments f on f.id = a.record_id
     where v_ops and a.tenant_id = v_ten');

do $t$ declare n int; b uuid; r jsonb; t timestamptz; begin
  if (select count(*) from t_al) < 5 then raise exception 'A0 empty'; end if;
  t := clock_timestamp(); perform count(*) from public.rks_alerts(); raise notice 'ms %', extract(epoch from clock_timestamp() - t) * 1000;
  select count(*) into n from ((select * from t_al except all select * from public.rks_alerts()) union all (select * from public.rks_alerts() except all select * from t_al)) q; if n <> 0 then raise exception 'A1 differs %', n; end if;
  if not public._bl_heading('other than the Port of Discharge.') or public._bl_heading('Hazira Port/Surat') or public._bl_heading('ICD TUMB') or public._bl_heading('Port Klang (Pelabuhan Klang)') or public._bl_heading(null) then raise exception 'A2'; end if;
  begin
    select id into b from public.ff_shipments where ref = 'RKSF2627000033'; update public.ff_shipments set fpod = null where id = b;
    r := public.bl_sync_apply(b, '{"fpod":"other than the Port of Discharge."}'); if (select fpod from public.ff_shipments where id = b) is not null or r -> 'refused' ->> 'fpod' is null then raise exception 'A3 %', r; end if;
    r := public.bl_sync_apply(b, '{"fpod":"ICD TUMB"}'); if (select fpod from public.ff_shipments where id = b) is distinct from 'ICD TUMB' then raise exception 'A4 %', r; end if;
    raise exception 'TESTS_OK';
  exception when others then if sqlerrm <> 'TESTS_OK' then raise; end if; end;
  /* undo the checker's own wrong fill: back to empty, as staff left it on 21 Dec */
  update public.ff_shipments set fpod = null where ref = 'RKSF2627000033' and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and fpod = 'other than the Port of Discharge.';
  update public.profiles set active_tenant_id = nullif(current_setting('app.keep_ten', true), '')::uuid where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
end $t$;
