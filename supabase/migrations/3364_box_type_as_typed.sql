-- 3364: a booking's own container type is kept as it was typed (F84). A size that already names a type ("20GP") got a foot mark at the end, so
-- rates saved before the containers were entered stood as 20GP' and would no longer match once the containers went in as 20GP. A bare number still
-- gets its mark (20 with GP is 20'GP), the same rule the screens use. The three rows already saved are put right by 3365.
create or replace function public.rks_own_type(p_size text, p_type text) returns text language sql immutable set search_path to 'public' as $$
  select nullif(
    case when btrim(coalesce(p_size, '')) = '' then ''
         when btrim(p_size) !~ '^\d+$' then btrim(p_size)
         else btrim(p_size) || '''' end
    || btrim(coalesce(p_type, '')), '')
$$;
