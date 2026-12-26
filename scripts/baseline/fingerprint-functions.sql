-- Read only. One line per function-name prefix: signature, attributes, grants and code with comments and spacing removed.
-- Run on live and on a database built from the baseline; the two results should be identical.
set search_path to '';
select string_agg(g||' '||cnt||' '||h, E'\n' order by g) from (
 select 'f:'||left(p.proname,5) g, count(*) cnt,
  left(md5(string_agg(md5(concat_ws('|', p.oid::regprocedure::text, pg_get_function_result(p.oid), pg_get_function_arguments(p.oid), p.prosecdef::text, p.provolatile::text,
     coalesce(p.proconfig::text,'-'), p.proisstrict::text, p.proparallel::text, (select lanname from pg_language l where l.oid = p.prolang), p.proleakproof::text, p.prokind::text,
     coalesce(p.proacl::text,'-'), regexp_replace(regexp_replace(regexp_replace(p.prosrc,'/\*([^*]|\*[^/])*\*/','','g'),'--[^\n]*','','g'),'\s+','','g'))), ',' order by p.oid::regprocedure::text)),6) h
 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p')
  and not exists (select 1 from pg_depend dp where dp.objid = p.oid and dp.deptype = 'e')
 group by 1) s;
