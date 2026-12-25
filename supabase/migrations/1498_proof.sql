-- 1498 proof, run on live 19 Dec 2026 (07:20 IST). Result: cols 18, rls true, policies 1,
-- funcs bl_layout_hint_remove/save/used all security definer, anon_exec false, auth_insert false, rows_now 0.
select (select count(*) from information_schema.columns where table_schema='public' and table_name='bl_layout_hints') as cols,
 (select relrowsecurity from pg_class where oid='public.bl_layout_hints'::regclass) as rls,
 (select count(*) from pg_policy where polrelid='public.bl_layout_hints'::regclass) as policies,
 (select string_agg(proname||':'||prosecdef::text, ', ' order by proname) from pg_proc where proname like 'bl_layout_hint_%') as funcs,
 has_function_privilege('anon','public.bl_layout_hint_save(text,text,text,text,int,jsonb,text,uuid,uuid)','execute') as anon_exec,
 has_table_privilege('authenticated','public.bl_layout_hints','insert') as auth_insert,
 (select count(*) from public.bl_layout_hints) as rows_now;
