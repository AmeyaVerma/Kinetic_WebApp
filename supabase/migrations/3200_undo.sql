-- Undo 3200
do $x$ declare d text := pg_get_functiondef('public.add_tds_letter(uuid,text,text,bigint,text)'::regprocedure); begin
  execute regexp_replace(d, '\s*perform set_config\(''app\.key_change'', ''1?'', true\);[^\n]*', '', 'g'); end $x$;
