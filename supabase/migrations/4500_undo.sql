-- Undo 4500: put every party name back exactly as it was before 4500 ran, and stop capitalising new names.
-- Old values come from _caps_4500_before. Names typed after 4500 ran stay in capitals.
set local lock_timeout = '5s';

do $once$
begin
  if not exists (select 1 from public._functions_before where migration = 4500 and signature = '(done)') then
    raise exception '4500 has not been run';
  end if;
end $once$;

do $undo$
declare s record; a text; col text;
begin
  for s in select * from public._party_name_caps_spec() loop
    execute format('drop trigger if exists a000_party_name_caps on public.%I', s.tbl);
    continue when not exists (select 1 from public._caps_4500_before b where b.tbl = s.tbl);
    execute format('alter table public.%I disable trigger user', s.tbl);
    foreach a in array s.cols loop
      col := ltrim(a, '^');
      execute format(
        'update public.%1$I t set %2$I = b.old
           from public._caps_4500_before b
          where b.tbl = %1$L and b.col = %2$L and b.row_id = t.id::text',
        s.tbl, col);
    end loop;
    execute format('alter table public.%I enable trigger user', s.tbl);
  end loop;
end $undo$;

drop table public._caps_4500_before;
drop function public._party_names_left_lower();
drop function public.tg_party_name_caps();
drop function public._caps_party_value(text, boolean);
drop function public._caps_first_line(text);
drop function public._party_name_caps_spec();

delete from public._functions_before where migration = 4500 and signature = '(done)';
notify pgrst, 'reload schema';
