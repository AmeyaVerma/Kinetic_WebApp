-- 4047 (Siddharth, 29 Dec 2026): "no need to put in the container numbers or our booking number ... Bkg no.-HBL no.-3x20": a debit note to an agent names each shipment
-- in one short line, on the PDF and on the SOA. The booking no. is the line's (freight); on NVOCC we are the line, so it is our own. After 4046. Undo: 4047_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4047) then raise exception '4047 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4046) then raise exception 'Run 4046 first. Nothing was changed.'; end if;
end $g$;

-- p_mix is '3 x 20GP + 1 x 40HC' and becomes 3x20+1x40
create function public._agent_note_label(p_line text, p_ref text, p_hbl text, p_mix text) returns text language sql immutable set search_path to 'public' as $f$
  select concat_ws('-', case when p_line is null then p_ref else coalesce(nullif(p_line, ''), 'Booking no. pending') end, coalesce(p_hbl, 'HBL pending'),
    coalesce((select string_agg(q.n || 'x' || q.z, '+' order by q.z) from (select coalesce(substring(m[2] from '^\d{2}'), trim(m[2])) as z, sum(m[1]::int) as n from regexp_matches(p_mix, '(\d+) x ([^+]+)', 'g') m group by 1) q), 'containers pending'))
$f$;
revoke all on function public._agent_note_label(text, text, text, text) from public, anon, authenticated;

do $x$ declare r record; d text; s text := 'public.agent_debit_note_make(jsonb)'; begin
  d := pg_get_functiondef(s::regprocedure);
  insert into public._functions_before (migration, signature, body) values (4047, s, d);
  for r in select * from (values
    (1, $a$'n', k.n, 'mix', k.mix)$a$, $b$'n', k.n, 'mix', k.mix, 'label', public._agent_note_label(k.line_no, k.ref, k.hbl, k.mix))$b$),
    (2, $a$string_agg(concat_ws(', ', k ->> 'ref', case when k ->> 'line_no' is not null then 'line booking ' || coalesce(nullif(k ->> 'line_no', ''), 'pending') end, 'HBL ' || coalesce(k ->> 'hbl', 'pending'),
                     coalesce(k ->> 'mix' || coalesce(': ' || (select string_agg(e ->> 'no', ' ') from jsonb_array_elements(k -> 'boxes') e), ''), 'containers pending')), '; ') as x$a$, $b$string_agg(k ->> 'label', ', ') as x$b$)) v(n, a, b) order by n
  loop
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4047: % has changed (part %).', s, r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $x$;
insert into public._functions_before (migration, signature, body) values (4047, '(done)', 'select 1');
notify pgrst, 'reload schema';
