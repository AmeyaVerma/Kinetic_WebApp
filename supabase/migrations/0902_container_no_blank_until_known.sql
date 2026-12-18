-- 0902 (Siddharth 12 Dec): a booking's containers are added as quantity × type first, and their numbers are typed later.
-- Quick add on the booking's Containers section failed with: null value in column "container_no" of relation "ff_containers" violates
-- not-null constraint. The screens already save a blank number as NULL; the table from 0162 still demanded one.
-- WRITTEN AND PROVED (0902_proof.sql), NOT APPLIED to live until Ameya runs it.
--
--   1. ff_containers.container_no may be NULL (a container booked, number not known yet).
--   2. A blank or spaces-only number is stored as NULL, never '' (a00_ trigger, runs before every other container trigger).
--      '' would collide with ff_container_activity_marks, where container_no '' means "the whole booking".
--   3. rks_free_day_action (0612) no longer fails on a container without a number (its log table keeps '' there).
--
-- Checked and left as they are, because they already work with a NULL number:
--   * No unique index or constraint on ff_containers.container_no. The duplicate checks are triggers that compare with '=' or skip a
--     blank number: guard_ff_container (0219, same booking and other open booking), guard_container_dup (0710, ongoing bookings),
--     guard_container_iso (0222, ISO 6346 check digit). NULL never matches, so any number of blank containers is allowed.
--   * The cap stays: guard_ff_container refuses a row beyond the booking's "Number of containers" (counted per row, blank or not), and
--     guard_container_count (0219) stops the number going below the rows already added.
--   * drop_marks_of_removed_container (0210) deletes marks "where container_no = old.container_no": a blank container deletes none.
--   * ff_container_vgm (0232), ff_container_totals (0185): no use of the number.
--   * Container dates and the lifecycle steps they tick (0272/0273 set_ff_container_dates, ff_step_eff) go by the row id.
--   * TEU and type counts (0622, 0760, 0791, 0851) count rows by size_type; DSR / arrival-sheet number lists (0255, 0266, 0272) and the BL
--     check (0236, 0249) already filter out blank numbers; the warnings (0503) skip blank numbers.
--   * Interplay with the unmerged branch claude/project-thread-n8k1ej (SQL 0800-0813): it counts TEU from the booked count when a booking
--     has no container rows. Blank containers are rows with a type, so TEU then comes from the rows; the two give the same answer.

alter table public.ff_containers alter column container_no drop not null;

create or replace function public.ff_container_no_blank_to_null() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if btrim(coalesce(new.container_no, '')) = '' then new.container_no := null; end if;
  return new;
end $$;
drop trigger if exists a00_ff_container_no_blank on public.ff_containers;
create trigger a00_ff_container_no_blank before insert or update of container_no on public.ff_containers
  for each row execute function public.ff_container_no_blank_to_null();

-- any '' saved by an older screen becomes NULL (runs once; nothing else changes)
update public.ff_containers set container_no = null where container_no is not null and btrim(container_no) = '';

-- Stand-in numbers (12 Dec, second pass): until this file is applied, the screens save a blank container as TBAZ9 + 5 digits + check digit
-- (owner code TBA, category Z: never a real box) and show it as blank. Turn every stand-in into a real blank now.
update public.ff_containers set container_no = null where container_no ~ '^TBAZ9[0-9]{6}$';

create or replace function public.rks_free_day_action(p_ff uuid, p_container text, p_action text, p_planned_on date default null, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if not public.can_write_ff() then raise exception 'You cannot change this booking.' using errcode = 'insufficient_privilege'; end if;
  if p_action not in ('chase', 'plan') then raise exception 'Unknown action.' using errcode = 'restrict_violation'; end if;
  if p_action = 'plan' and p_planned_on is null then raise exception 'Choose the planned date.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id()) then
    raise exception 'That booking does not exist.' using errcode = 'no_data_found';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_free_day_actions (ff_shipment_id, container_no, action, planned_on, note, by_name)
  values (p_ff, coalesce(trim(p_container), ''), p_action, p_planned_on, nullif(trim(coalesce(p_note, '')), ''), coalesce(v_me, 'Staff'));
end $$;
revoke all on function public.rks_free_day_action(uuid, text, text, date, text) from public, anon;
grant execute on function public.rks_free_day_action(uuid, text, text, date, text) to authenticated;
