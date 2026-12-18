-- 0809 (M6 item 83): booking History records WHO unticked a lifecycle step.
-- Before: History showed every untick as "Someone", and automatic unticks (container dates) did not store the user at all.
-- After:
--   * every untick stores the signed-in user (unticked_by) and their name, whatever path made it
--     (untick button, undo, container-date auto untick, booking reuse) through one trigger;
--   * History shows that name; for an automatic untick it adds the source, e.g. "Chitra Staff · Container dates",
--     and the reason when one was saved.
-- Old unticks keep whatever was stored (name text, else "Someone").
-- Safe to re-run.

create or replace function public.tg_m6_untick_who()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare v_uid uuid := auth.uid();
begin
  if new.unticked_at is not null and old.unticked_at is null then
    if new.unticked_by is null then new.unticked_by := v_uid; end if;
    if new.unticked_by_name is null and new.unticked_by is not null then
      select p.name into new.unticked_by_name from public.profiles p where p.id = new.unticked_by;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists zz_m6_untick_who on public.ff_lifecycle_ticks;
create trigger zz_m6_untick_who before update of unticked_at on public.ff_lifecycle_ticks
  for each row execute function public.tg_m6_untick_who();

-- History: the untick line names the user (from the stored id), else the stored name, else "Someone".
create or replace function public._m6_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'M6 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

do $$
begin
  if pg_get_functiondef('public.rks_booking_history_detail(uuid)'::regprocedure) ~ 'm6 untick who' then return; end if;
  perform public._m6_patch('public.rks_booking_history_detail(uuid)'::regprocedure,
    $o$select t.unticked_at, 'Someone', 'Lifecycle', t.step_name, 'Done ' || to_char(t.done_on, 'DD-Mon-YYYY'), 'Unticked'$o$,
    $n$select t.unticked_at, /* m6 untick who */
           coalesce((select p.name from public.profiles p where p.id = t.unticked_by)
                    || coalesce(' · ' || nullif(t.unticked_by_name, (select p.name from public.profiles p where p.id = t.unticked_by)), ''),
                    t.unticked_by_name, 'Someone'),
           'Lifecycle', t.step_name, 'Done ' || to_char(t.done_on, 'DD-Mon-YYYY'),
           'Unticked' || coalesce(': ' || nullif(btrim(t.untick_reason), ''), '')$n$);
end $$;

drop function public._m6_patch(regprocedure, text, text);
