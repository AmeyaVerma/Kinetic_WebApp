-- 0891 (Siddharth 105): every exchange-rate entry carries the real name of the person who entered it.
-- File only: NOT applied. Run by Ameya when he chooses, as one transaction (no begin/commit inside, so the proof can wrap it).
-- A BEFORE trigger stamps fx_rates.entered_by with the signed-in person's profile name on insert, and on an update that
-- changes the rate or the proof. Rows written by the server with no signed-in person keep what they were given.
-- Old rows that say only "staff" are not rewritten (nobody can tell who that was); the screen shows "Name not recorded" for them.
-- Until this runs, the screen shows the proof uploader's name where it has one.

create or replace function public.fx_entered_by_stamp() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and new.rate_inr is not distinct from old.rate_inr and new.proof_path is not distinct from old.proof_path then
    new.entered_by := old.entered_by; return new;
  end if;
  select nullif(trim(name), '') into v_me from public.profiles where id = auth.uid();
  if v_me is not null then new.entered_by := v_me; end if;
  return new;
end $$;
revoke all on function public.fx_entered_by_stamp() from public, anon;
drop trigger if exists aa_fx_entered_by_stamp on public.fx_rates;
create trigger aa_fx_entered_by_stamp before insert or update on public.fx_rates for each row execute function public.fx_entered_by_stamp();
