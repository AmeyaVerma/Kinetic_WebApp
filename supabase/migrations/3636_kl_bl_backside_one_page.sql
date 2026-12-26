-- A second run stops here and changes nothing; 3636_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3636 and signature = '(done)') then raise exception '3636 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3636 (A18): the owner on the backside of the Kinetic BL: "use only the one i sent pls do not change it at any cost". 3503 let an Admin put another file in its place.
-- That is closed: the page that is part of the ERP is the only one. Nothing is deleted: the two columns stay, and what may stand in them is neither used for a new BL nor changed.
-- A BL that was already issued keeps the page it was issued with.
create or replace function public.tg_kl_one_backside() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_table_name = 'company_settings' then
    if (new.kl_bl_backside_path is not null and (tg_op = 'INSERT' or new.kl_bl_backside_path is distinct from old.kl_bl_backside_path))
       or (new.kl_bl_backside_sha256 is not null and (tg_op = 'INSERT' or new.kl_bl_backside_sha256 is distinct from old.kl_bl_backside_sha256)) then
      raise exception 'The backside of the Kinetic BL is fixed. No other file can be put in its place.' using errcode = 'restrict_violation';
    end if;
  elsif new.snapshot ? 'backside' and (tg_op = 'INSERT' or new.snapshot -> 'backside' is distinct from old.snapshot -> 'backside') then
    raise exception 'The backside of the Kinetic BL is fixed. A BL cannot be issued with another page.' using errcode = 'restrict_violation';
  end if;
  return new;
end $function$;
revoke all on function public.tg_kl_one_backside() from public, anon, authenticated;
create trigger kl_one_backside before insert or update of kl_bl_backside_path, kl_bl_backside_sha256 on public.company_settings for each row execute function public.tg_kl_one_backside();
create trigger kl_one_backside before insert or update of snapshot on public.document_versions for each row execute function public.tg_kl_one_backside();

insert into public._functions_before (migration, signature, body) values (3636, '(done)', 'select 1');
notify pgrst, 'reload schema';
