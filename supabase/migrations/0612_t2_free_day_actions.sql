-- T2 (Operations lists): Chase and Plan on the Free days board, per container.
-- Chase = the team chased the customer about this container; Plan = the pickup or empty return is planned for a date.
-- Every row is kept (who and when), so the board shows the latest action of each container. No money here. Safe to run twice.
create table if not exists public.ff_free_day_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  container_no text not null,
  action text not null check (action in ('chase', 'plan')),
  planned_on date,
  note text,
  by_id uuid default auth.uid(),
  by_name text,
  at timestamptz not null default now()
);
create index if not exists ff_free_day_actions_ff_idx on public.ff_free_day_actions (ff_shipment_id, container_no, at desc);
alter table public.ff_free_day_actions enable row level security;
drop policy if exists ff_free_day_actions_read on public.ff_free_day_actions;
create policy ff_free_day_actions_read on public.ff_free_day_actions for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_ff()));
grant select on public.ff_free_day_actions to authenticated;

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
  values (p_ff, trim(p_container), p_action, p_planned_on, nullif(trim(coalesce(p_note, '')), ''), coalesce(v_me, 'Staff'));
end $$;
revoke all on function public.rks_free_day_action(uuid, text, text, date, text) from public, anon;
grant execute on function public.rks_free_day_action(uuid, text, text, date, text) to authenticated;
