-- 2043 proof (run after applying): slot check lists SI and HBL_DRAFT, the save function is security definer and closed to anon,
-- Result on live 19 Dec 2026: slot_check lists HBL, MBL, SI, HBL_DRAFT; secdef true; anon_exec false; auth_insert false; bl_rows 0.
-- authenticated still cannot insert into the table directly, HBL/MBL rows untouched.
select (select pg_get_constraintdef(oid) from pg_constraint where conname = 'bl_layout_hints_slot_check') as slot_check,
 (select prosecdef from pg_proc where oid = 'public.bl_layout_hint_save(text,text,text,text,int,jsonb,text,uuid,uuid)'::regprocedure) as secdef,
 has_function_privilege('anon','public.bl_layout_hint_save(text,text,text,text,int,jsonb,text,uuid,uuid)','execute') as anon_exec,
 has_table_privilege('authenticated','public.bl_layout_hints','insert') as auth_insert,
 (select count(*) from public.bl_layout_hints where slot in ('HBL','MBL')) as bl_rows;
