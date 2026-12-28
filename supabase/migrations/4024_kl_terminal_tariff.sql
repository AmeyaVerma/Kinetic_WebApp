-- 4024 · Terminal tariff, Kinetic only: what we pay the terminals (Siddharth, 28 Dec: "one is our tariff and one is the terminal's tariff ... for each terminal a card with its charges"; "keep it to Admins and Accounts")
-- kl_terminal_tariffs: one row = the whole tariff of one terminal from a date: charges and THC (20' and 40'), storage by days. Nothing is changed or deleted: a new date is a new row, and a
--   correction on the same date marks the old row as replaced, so what stood on any day can always be read.
-- Rights: Admins see and change it. Accounts (whoever records receipts) see it. Everybody else is refused by the database, not only on the screen. No direct access to the table.
-- kl_tariff_ports(): the ports of "Our tariff" with how many standard charges and which agents have their own rates, for POL and POD.
-- The figures themselves are not in this file: the repository is public. They are loaded apart, through the same save.
-- RKS and Fedrex: refused, nothing changes. Undo: 4024_undo.sql (stops when tariffs were saved)
do $once$ begin if exists (select 1 from public._functions_before where migration = 4024 and signature = '(done)') then raise exception '4024 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again

create table public.kl_terminal_tariffs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  code text not null check (code ~ '^[A-Z0-9]{2,12}$'), name text not null check (length(btrim(name)) between 2 and 80), place text not null check (length(btrim(place)) between 2 and 60), sort int not null default 0,
  valid_from date not null, charges jsonb not null default '[]' check (jsonb_typeof(charges) = 'array'), storage jsonb not null default '[]' check (jsonb_typeof(storage) = 'array'),
  note text check (length(note) <= 1000), created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default clock_timestamp(), replaced_at timestamptz);
create unique index kl_terminal_tariffs_day on public.kl_terminal_tariffs (tenant_id, code, valid_from) where replaced_at is null;
alter table public.kl_terminal_tariffs enable row level security;
revoke all on public.kl_terminal_tariffs from public, anon, authenticated; -- only through the functions below
create function public._kl_tt_keep() returns trigger language plpgsql set search_path to 'public' as $$ begin
  if tg_op = 'DELETE' or to_jsonb(new) - 'replaced_at' is distinct from to_jsonb(old) - 'replaced_at' or old.replaced_at is not null then
    raise exception 'A saved tariff is kept. Save a new one instead.' using errcode = 'restrict_violation'; end if;
  return new; end $$;
create trigger kl_tt_keep before update or delete on public.kl_terminal_tariffs for each row execute function public._kl_tt_keep();

create function public._kl_tt_right(p_change boolean) returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public.auth_tenant_id();
begin
  if v is null or not public.kl_tenant(v) or not (public.is_admin() or (not p_change and public.holds_staff(auth.uid(), v, 'acc.receipts.use'))) then
    raise exception '%', case when p_change then 'Only an Admin can change the terminal tariff.' else 'The terminal tariff is for Admins and Accounts.' end using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;

/* every terminal with the tariff of a day (today when empty), the date of the next one, and how many earlier ones there are */
create function public.kl_tt_list(p_date date default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public._kl_tt_right(false); d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  return jsonb_build_object('can_edit', public.is_admin(), 'terminals', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'place', t.place, 'from', t.valid_from, 'charges', t.charges, 'storage', t.storage, 'note', t.note, 'by', t.created_by_name, 'at', t.created_at,
      'next', (select min(n.valid_from) from public.kl_terminal_tariffs n where n.tenant_id = v and n.code = t.code and n.replaced_at is null and n.valid_from > d),
      'dates', (select jsonb_agg(n.valid_from order by n.valid_from desc) from public.kl_terminal_tariffs n where n.tenant_id = v and n.code = t.code and n.replaced_at is null)) order by t.sort, t.code), '[]')
    from (select distinct on (x.code) x.* from public.kl_terminal_tariffs x where x.tenant_id = v and x.replaced_at is null order by x.code, (x.valid_from <= d) desc, case when x.valid_from <= d then x.valid_from end desc, x.valid_from) t));
end $$;

/* one amount as typed: empty, or a number from 0 to under 1,00,00,000 */
create function public._kl_tt_amt(p jsonb, p_what text) returns void language plpgsql immutable set search_path to 'public' as $$ begin
  if p is null or jsonb_typeof(p) = 'null' then return; end if;
  if jsonb_typeof(p) <> 'number' or (p #>> '{}')::numeric < 0 or (p #>> '{}')::numeric >= 1e7 then raise exception '%: that is not an amount.', p_what using errcode = 'restrict_violation'; end if;
end $$;

create function public.kl_tt_save(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v uuid := public._kl_tt_right(true); v_code text := upper(btrim(coalesce(p ->> 'code', ''))); v_name text := btrim(coalesce(p ->> 'name', '')); v_from date := nullif(p ->> 'from', '')::date; v_place text := btrim(coalesce(p ->> 'place', ''));
  c jsonb; s jsonb; o public.kl_terminal_tariffs%rowtype; v_id uuid; v_sort int;
begin
  if v_code !~ '^[A-Z0-9]{2,12}$' then raise exception 'Type the short name of the terminal, letters and numbers only.' using errcode = 'restrict_violation'; end if;
  if length(v_name) < 2 then raise exception 'Type the name of the terminal.' using errcode = 'restrict_violation'; end if;
  if length(v_place) < 2 then raise exception 'Type the port of the terminal.' using errcode = 'restrict_violation'; end if;
  if v_from is null then raise exception 'Choose the date this tariff starts.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p -> 'charges') is distinct from 'array' or jsonb_typeof(p -> 'storage') is distinct from 'array' then raise exception 'Nothing to save.' using errcode = 'restrict_violation'; end if;
  if jsonb_array_length(p -> 'charges') > 200 or jsonb_array_length(p -> 'storage') > 60 then raise exception 'That is too long for one tariff.' using errcode = 'restrict_violation'; end if;
  for c in select * from jsonb_array_elements(p -> 'charges') loop
    if coalesce(btrim(c ->> 'name'), '') = '' then raise exception 'A charge has no name.' using errcode = 'restrict_violation'; end if;
    if coalesce(c ->> 'part', '') not in ('charge', 'thc') or coalesce(c ->> 'cur', '') !~ '^[A-Z]{3}$' then raise exception '%: the currency or the kind is missing.', c ->> 'name' using errcode = 'restrict_violation'; end if;
    perform public._kl_tt_amt(c -> 'a20', c ->> 'name'), public._kl_tt_amt(c -> 'a40', c ->> 'name');
  end loop;
  for s in select * from jsonb_array_elements(p -> 'storage') loop
    if coalesce(btrim(s ->> 'title'), '') = '' or coalesce(s ->> 'cur', '') !~ '^[A-Z]{3}$' or jsonb_typeof(s -> 'days') is distinct from 'array' then raise exception 'A storage block has no heading or no currency.' using errcode = 'restrict_violation'; end if;
    for c in select * from jsonb_array_elements(s -> 'days') loop
      if coalesce(btrim(c ->> 'd'), '') = '' then raise exception '%: a row has no days.', s ->> 'title' using errcode = 'restrict_violation'; end if;
      perform public._kl_tt_amt(c -> 'a20', (s ->> 'title') || ', ' || (c ->> 'd')), public._kl_tt_amt(c -> 'a40', (s ->> 'title') || ', ' || (c ->> 'd'));
    end loop;
  end loop;
  perform pg_advisory_xact_lock(hashtextextended('kl_tt:' || v || v_code, 0));
  -- the tariff the person opened must still be the one that stands
  if nullif(p ->> 'opened', '') is not null and exists (select 1 from public.kl_terminal_tariffs x where x.id = (p ->> 'opened')::uuid and x.replaced_at is not null) then
    raise exception 'This tariff was saved by somebody else after you opened it. Yours is not saved. Open it again to see the change.' using errcode = 'restrict_violation'; end if;
  if nullif(p ->> 'opened', '') is null and exists (select 1 from public.kl_terminal_tariffs x where x.tenant_id = v and x.code = v_code) then
    raise exception '% is on the list already.', v_code using errcode = 'restrict_violation'; end if;
  select * into o from public.kl_terminal_tariffs x where x.tenant_id = v and x.code = v_code and x.valid_from = v_from and x.replaced_at is null;
  if o.id is not null and o.name = v_name and o.place = v_place and o.charges = p -> 'charges' and o.storage = p -> 'storage' and o.note is not distinct from nullif(btrim(p ->> 'note'), '') then return o.id; end if;
  if o.id is not null then update public.kl_terminal_tariffs set replaced_at = clock_timestamp() where id = o.id; end if;
  select coalesce((select x.sort from public.kl_terminal_tariffs x where x.tenant_id = v and x.code = v_code order by x.created_at desc limit 1), (select max(x.sort) + 1 from public.kl_terminal_tariffs x where x.tenant_id = v), 1) into v_sort;
  insert into public.kl_terminal_tariffs (tenant_id, code, name, place, sort, valid_from, charges, storage, note, created_by_name)
  values (v, v_code, v_name, v_place, v_sort, v_from, p -> 'charges', p -> 'storage', nullif(btrim(p ->> 'note'), ''), (select x.name from public.profiles x where x.id = auth.uid())) returning id into v_id;
  return v_id;
end $$;

/* what was saved for a terminal, newest first */
create function public.kl_tt_history(p_code text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public._kl_tt_right(false);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'from', x.valid_from, 'by', x.created_by_name, 'at', x.created_at, 'replaced', x.replaced_at is not null, 'charges', x.charges, 'storage', x.storage, 'note', x.note) order by x.created_at desc), '[]')
            from public.kl_terminal_tariffs x where x.tenant_id = v and x.code = p_code);
end $$;

/* the ports of "Our tariff": for POL (Export) and POD (Import), how many standard charges stand and which agents have rates of their own today or from a later day */
create function public.kl_tariff_ports() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public._lc_view(); d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.kl_tenant(v) then raise exception 'This page is for Kinetic.' using errcode = 'insufficient_privilege'; end if;
  return coalesce((with r as (
      select distinct on (z.port_id, z.direction, z.agent_id, z.charge_id) z.port_id, z.direction, z.agent_id, z.removed from public.lc_rates z
       where z.tenant_id = v and z.party_id is null and z.replaced_at is null and (z.valid_to is null or z.valid_to >= d)
       order by z.port_id, z.direction, z.agent_id, z.charge_id, (z.valid_from <= d) desc, case when z.valid_from <= d then z.valid_from end desc, z.valid_from),
    n as (select port_id, direction, agent_id, count(*) c from r where not removed group by 1, 2, 3)
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'code', p.code, 'country', p.country,
        'export', coalesce((select n.c from n where n.port_id = p.id and n.direction = 'Export' and n.agent_id is null), 0), 'import', coalesce((select n.c from n where n.port_id = p.id and n.direction = 'Import' and n.agent_id is null), 0),
        'agents', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'dir', n.direction, 'charges', n.c) order by a.name) from n join public.agents a on a.id = n.agent_id where n.port_id = p.id), '[]')) order by p.name)
      from public.lc_ports l join public.sea_ports p on p.id = l.port_id where l.tenant_id = v and l.active), '[]');
end $$;

do $g$ declare f text; begin
  foreach f in array array['_kl_tt_right(boolean)', '_kl_tt_amt(jsonb,text)', '_kl_tt_keep()'] loop execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['kl_tt_list(date)', 'kl_tt_save(jsonb)', 'kl_tt_history(text)', 'kl_tariff_ports()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated, service_role'; end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (4024, '(done)', 'select 1');
notify pgrst, 'reload schema';
