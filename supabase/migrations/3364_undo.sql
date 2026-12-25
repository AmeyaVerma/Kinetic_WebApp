-- Undo of 3364_box_type_as_typed.sql. Undo 3365 first.
create or replace function public.rks_own_type(p_size text, p_type text) returns text language sql immutable set search_path to 'public' as $function$
  select nullif(
    case when btrim(coalesce(p_size, '')) = '' then ''
         when btrim(p_size) ~ '[''′]' then btrim(p_size)
         else btrim(p_size) || '''' end
    || btrim(coalesce(p_type, '')), '')
$function$;
