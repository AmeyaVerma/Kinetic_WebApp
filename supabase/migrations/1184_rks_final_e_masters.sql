-- 1184 RKS final build, Part E: Master data.
-- Written only. NOT APPLIED. Apply after 1183.
--   1. Lines: free days per line (his words: "each booking copies them and can change them; this is the starting number for the
--      detention tile"). lines.free_days, edited on Master data > Lines. A new booking with a line and no free days of its own copies
--      the line's number (before-insert trigger, RKS only). Changing a line's free days later does not touch existing bookings.
--   2. Lifecycle steps: a new "Arrived at FPOD" step in the Export and Import lists (Sea FCL and Sea LCL), RKS only, optional, a
--      dated tick. It sits right after "Containers loaded and vessel sailed" (export) and "Containers discharged at FPOD" (import
--      keeps its own step; the new one goes after it only when that list has no FPOD arrival step yet).
--      Other parts of this build (the booking Lifecycle, Part B) may add the same step: matched by code (exp_arrived_fpod /
--      imp_arrived_fpod) or by the name "Arrived at FPOD", so running both adds it once. Steps after it move down one place
--      (seq + 1); ticks are kept because ticks are matched by step id and code, never by position.
-- Rollback: alter table public.lines drop column free_days; drop trigger if exists ab_rks_line_free_days on public.ff_shipments;
--   drop function public.rks_line_free_days(); delete from lifecycle_steps where code in ('exp_arrived_fpod','imp_arrived_fpod')
--   and not exists (ticks on them).

-- 1. free days per line
alter table public.lines add column if not exists free_days integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'lines_free_days_ck') then
    alter table public.lines add constraint lines_free_days_ck check (free_days is null or free_days between 0 and 365);
  end if;
end $$;

create or replace function public.rks_line_free_days() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.free_days is null and new.line_id is not null and public.is_rks_tenant(new.tenant_id) then
    select l.free_days into new.free_days from public.lines l where l.id = new.line_id;
  end if;
  return new;
end $$;
drop trigger if exists ab_rks_line_free_days on public.ff_shipments;
create trigger ab_rks_line_free_days before insert on public.ff_shipments for each row execute function public.rks_line_free_days();

-- a booking whose line is picked after it was made: copy too, when it still has no free days
create or replace function public.rks_line_free_days_upd() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.free_days is null and new.line_id is not null and new.line_id is distinct from old.line_id and public.is_rks_tenant(new.tenant_id) then
    select l.free_days into new.free_days from public.lines l where l.id = new.line_id;
  end if;
  return new;
end $$;
drop trigger if exists ab_rks_line_free_days_upd on public.ff_shipments;
create trigger ab_rks_line_free_days_upd before update of line_id on public.ff_shipments for each row execute function public.rks_line_free_days_upd();

-- 2. "Arrived at FPOD"
do $$
declare r record; v_anchor int; v_code text;
begin
  for r in
    select distinct s.tenant_id, s.direction, s.mode from public.lifecycle_steps s
     where public.is_rks_tenant(s.tenant_id) and s.mode in ('Sea FCL', 'Sea LCL') and s.direction in ('Export', 'Import')
  loop
    v_code := case r.direction when 'Export' then 'exp_arrived_fpod' else 'imp_arrived_fpod' end;
    continue when exists (select 1 from public.lifecycle_steps x where x.tenant_id = r.tenant_id and x.direction = r.direction and x.mode = r.mode
                           and (x.code = v_code or lower(x.name) like 'arrived at fpod%'));
    select max(x.seq) into v_anchor from public.lifecycle_steps x
     where x.tenant_id = r.tenant_id and x.direction = r.direction and x.mode = r.mode
       and x.code = case r.direction when 'Export' then 'exp_sailed' else 'imp_discharged' end;
    if v_anchor is null then  -- no anchor step: put it before the closing step
      select min(x.seq) - 1 into v_anchor from public.lifecycle_steps x
       where x.tenant_id = r.tenant_id and x.direction = r.direction and x.mode = r.mode and x.is_closing;
    end if;
    continue when v_anchor is null;
    update public.lifecycle_steps x set seq = x.seq + 1
     where x.tenant_id = r.tenant_id and x.direction = r.direction and x.mode = r.mode and x.seq > v_anchor;
    insert into public.lifecycle_steps (tenant_id, direction, mode, seq, code, name, active, is_closing, kind, optional, invoicing, owner_role)
    values (r.tenant_id, r.direction, r.mode, v_anchor + 1, v_code, 'Arrived at FPOD', true, false, 'tick', true, false, 'Operations');
  end loop;
end $$;
