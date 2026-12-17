-- 1350  Kinetic Line: every change to a D&D tariff is kept in a history (K-F73, audit row 017).
-- Who changed what and when, for free days, currency, validity and each slab rate. Kinetic tariffs only:
-- dnd_tariffs and dnd_tariff_slabs hold Kinetic rows only today, and the trigger checks the tenant anyway.
-- Read: Admin and the kl.amounts.view tick (same people who see the rates). Nobody writes it by hand (no write policy).
-- Schema only. Needs 1000 (kl_tenant, kl_sees_amounts) and 1005 (dnd_tariffs, dnd_tariff_slabs).

create table if not exists public.dnd_tariff_history (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  tariff_id       uuid,                    -- kept after a tariff is deleted (no foreign key on purpose)
  slab_id         uuid,
  tariff_name     text,
  direction       text,
  equipment_class text,
  what            text not null,           -- plain words, e.g. 'Free days', '20 ft rate, days 1 to 7'
  old_value       text,
  new_value       text,
  changed_by      uuid,
  changed_by_name text,
  changed_at      timestamptz not null default now()
);
create index if not exists dnd_tariff_history_tenant_idx on public.dnd_tariff_history (tenant_id, changed_at desc);

create or replace function public.kl_dnd_tariff_log() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  t record; v_tid uuid; v_who uuid := auth.uid(); v_name text; v_days text; v_from int; v_to int;
begin
  if tg_table_name = 'dnd_tariffs' then
    v_tid := coalesce(new.id, old.id);
    select coalesce(new.tenant_id, old.tenant_id) tenant_id, coalesce(new.name, old.name) name,
           coalesce(new.direction, old.direction) direction, coalesce(new.equipment_class, old.equipment_class) equipment_class
      into t;
  else
    v_tid := coalesce(new.tariff_id, old.tariff_id);
    select x.tenant_id, x.name, x.direction, x.equipment_class into t from public.dnd_tariffs x where x.id = v_tid;
    if not found then return coalesce(new, old); end if;   -- the tariff itself is being deleted
  end if;
  if not public.kl_tenant(t.tenant_id) then return coalesce(new, old); end if;
  if v_who is not null then
    select coalesce(nullif(p.name, ''), p.username, p.email) into v_name from public.profiles p where p.id = v_who;
  end if;
  v_name := coalesce(v_name, case when v_who is null then 'System' else 'Unknown user' end);

  if tg_table_name = 'dnd_tariffs' then
    if tg_op = 'INSERT' then
      insert into public.dnd_tariff_history (tenant_id, tariff_id, tariff_name, direction, equipment_class, what, old_value, new_value, changed_by, changed_by_name)
      values (t.tenant_id, v_tid, t.name, t.direction, t.equipment_class, 'Tariff added', null, new.free_days || ' free days, ' || new.currency, v_who, v_name);
    elsif tg_op = 'DELETE' then
      insert into public.dnd_tariff_history (tenant_id, tariff_id, tariff_name, direction, equipment_class, what, old_value, new_value, changed_by, changed_by_name)
      values (t.tenant_id, v_tid, t.name, t.direction, t.equipment_class, 'Tariff removed', old.free_days || ' free days, ' || old.currency, null, v_who, v_name);
    else
      insert into public.dnd_tariff_history (tenant_id, tariff_id, tariff_name, direction, equipment_class, what, old_value, new_value, changed_by, changed_by_name)
      select t.tenant_id, v_tid, t.name, t.direction, t.equipment_class, c.what, c.o, c.n, v_who, v_name
        from (values
          ('Free days', old.free_days::text, new.free_days::text),
          ('Currency', old.currency, new.currency),
          ('Valid from', to_char(old.valid_from, 'DD/MM/YYYY'), to_char(new.valid_from, 'DD/MM/YYYY')),
          ('Valid to', to_char(old.valid_to, 'DD/MM/YYYY'), to_char(new.valid_to, 'DD/MM/YYYY')),
          ('Name', old.name, new.name)
        ) c(what, o, n)
       where c.o is distinct from c.n;
    end if;
    return coalesce(new, old);
  end if;

  -- slabs
  v_from := case when tg_op = 'DELETE' then old.from_day else new.from_day end;
  v_to   := case when tg_op = 'DELETE' then old.to_day else new.to_day end;
  v_days := 'days ' || v_from || case when v_to is null then ' on' else ' to ' || v_to end;
  if tg_op = 'INSERT' then
    insert into public.dnd_tariff_history (tenant_id, tariff_id, slab_id, tariff_name, direction, equipment_class, what, old_value, new_value, changed_by, changed_by_name)
    values (t.tenant_id, v_tid, new.id, t.name, t.direction, t.equipment_class, 'Slab added, ' || v_days, null,
            '20 ft ' || new.rate_20 || ', 40 ft ' || new.rate_40, v_who, v_name);
  elsif tg_op = 'DELETE' then
    insert into public.dnd_tariff_history (tenant_id, tariff_id, slab_id, tariff_name, direction, equipment_class, what, old_value, new_value, changed_by, changed_by_name)
    values (t.tenant_id, v_tid, old.id, t.name, t.direction, t.equipment_class, 'Slab removed, ' || v_days,
            '20 ft ' || old.rate_20 || ', 40 ft ' || old.rate_40, null, v_who, v_name);
  else
    insert into public.dnd_tariff_history (tenant_id, tariff_id, slab_id, tariff_name, direction, equipment_class, what, old_value, new_value, changed_by, changed_by_name)
    select t.tenant_id, v_tid, new.id, t.name, t.direction, t.equipment_class, c.what, c.o, c.n, v_who, v_name
      from (values
        ('20 ft rate, ' || v_days, old.rate_20::text, new.rate_20::text),
        ('40 ft rate, ' || v_days, old.rate_40::text, new.rate_40::text),
        ('Slab days', old.from_day || ' to ' || coalesce(old.to_day::text, 'on'), new.from_day || ' to ' || coalesce(new.to_day::text, 'on'))
      ) c(what, o, n)
     where c.o is distinct from c.n;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.kl_dnd_tariff_log() from public, anon, authenticated;

drop trigger if exists kl_dnd_tariff_log on public.dnd_tariffs;
create trigger kl_dnd_tariff_log after insert or update or delete on public.dnd_tariffs
  for each row execute function public.kl_dnd_tariff_log();
drop trigger if exists kl_dnd_slab_log on public.dnd_tariff_slabs;
create trigger kl_dnd_slab_log after insert or update or delete on public.dnd_tariff_slabs
  for each row execute function public.kl_dnd_tariff_log();

alter table public.dnd_tariff_history enable row level security;
drop policy if exists "kl dnd tariff history read" on public.dnd_tariff_history;
create policy "kl dnd tariff history read" on public.dnd_tariff_history for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
-- No insert, update or delete policy: rows come only from the trigger.
revoke all on public.dnd_tariff_history from anon;
grant select on public.dnd_tariff_history to authenticated;
revoke insert, update, delete on public.dnd_tariff_history from authenticated;
