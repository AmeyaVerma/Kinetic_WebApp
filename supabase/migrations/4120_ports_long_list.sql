-- 4120 (siddharth, 2 January 2027: "add all ports to the ports list/master", RKS and Kinetic). Makes the sea port master ready for a list of about 17,500 ports. Adds no port.
-- other_names: the other spellings of a port (Genova for Genoa), which every port box searches.
-- minor: one of the many small ports of the UN list. It can be picked like any other, comes after the big ones, and is not guessed from a few words of text (_lc_port, the BL reader).
-- from_list: the day a port came in with the UN list. Only its own company sees such a row, so Fedrex's view of the masters stays as it is; the undo goes by it too.
-- Undo: 4120_undo.sql (after 4121_undo.sql). Run before the website; the website before 4121.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4120) then raise exception '4120 has already been run. Nothing was changed.'; end if;
end $g$;
insert into public._functions_before (migration, signature, body) values (4120, '(done)', 'select 1');
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4120: % has changed. Nothing was changed.', s; end if;
  insert into public._functions_before (migration, signature, body) values (4120, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

alter table public.sea_ports
  add column other_names text, add column minor boolean not null default false, add column from_list date,
  -- '|genoa|itgoa|genova|': every name and the code between bars, in small letters, nothing but letters, figures and single spaces
  add column find text generated always as ('|' || btrim(regexp_replace(regexp_replace(lower(name || '|' || coalesce(code, '') || '|' || coalesce(other_names, '')), '[^a-z0-9|]+', ' ', 'g'), ' *[|] *', '|', 'g')) || '|') stored;
comment on column public.sea_ports.other_names is 'Other spellings, with " | " between them. Searched by every port box.';
create index sea_ports_own_name_idx on public.sea_ports (tenant_id, upper(btrim(name)));
create index sea_ports_own_code_idx on public.sea_ports (tenant_id, upper(code));
create index sea_ports_own_bracket_idx on public.sea_ports (tenant_id, upper(btrim(substring(name from '\(([^)]*)\)'))));
create index sea_ports_upper_name_idx on public.sea_ports (upper(name));
create index sea_ports_upper_code_idx on public.sea_ports (upper(code));
create index sea_ports_main_idx on public.sea_ports (tenant_id, name) where not minor;

create policy list_rows_own_company on public.sea_ports as restrictive for select
  using (from_list is null or tenant_id = (select public.auth_tenant_id()));

-- a port guessed from part of a text ("MUNDRA PORT SEZ"), as before: only among the ports that are not minor. A whole name or a code finds every port.
select pg_temp.swap('public._lc_port(uuid, text)', 'p.pending_by is null and length(btrim(p.name)) >= 4', 'p.pending_by is null and not p.minor and length(btrim(p.name)) >= 4');
select pg_temp.swap('public._bl_learned_value(uuid, text, text)', 'from public.sea_ports p where length(public._bl_tight(p.name)) >= 4', 'from public.sea_ports p where not p.minor and length(public._bl_tight(p.name)) >= 4');

-- The port boxes and the master page. What is typed is looked for in the names, the code and the other names:
-- a whole name or code first, then the big ports that start with it (or have a word that does), then the small ones, then the rest.
create function public.sea_port_search(p_q text default '', p_limit int default 12, p_offset int default 0)
returns table (id uuid, name text, code text, country text, other_names text, minor boolean, pending boolean, created_at timestamptz, total bigint)
language sql stable set search_path = '' as $f$
  with w as (select btrim(regexp_replace(lower(coalesce(p_q, '')), '[^a-z0-9]+', ' ', 'g')) q, btrim(coalesce(p_q, '')) typed),
  hit as (
    select p.*, case when w.q = '' then 0 when p.find like '%|' || w.q || '|%' then 0 when p.find like '%|' || w.q || '%' then 1 when p.find like '% ' || w.q || '%' then 2 else 3 end at
      from w, public.sea_ports p
     where case when w.typed = '' then true when w.q = '' then p.name ilike '%' || replace(w.typed, '%', '') || '%' else p.find like '%' || w.q || '%' end)
  select h.id, h.name, h.code, h.country, h.other_names, h.minor, h.pending_by is not null, h.created_at, count(*) over () from hit h
   order by h.at > 0, h.at = 3, h.minor, h.at, lower(h.name), h.id limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0) $f$;

-- What a list, a BL or a sheet needs to name its ports: every port that is not minor, every port a booking uses, and the ones asked for. Read in pages, in the order of id.
create function public.sea_ports_known(p_names text[] default null, p_ids text[] default null)
returns table (id uuid, name text, code text, country text) language sql stable set search_path = '' as $f$
  with n as (select upper(btrim(x)) k from unnest(p_names) x union
             select upper(btrim(x)) from public.bookings b, unnest(array[b.pol, b.pod, b.port_of_receipt, b.final_place_of_discharge]) x union
             select upper(btrim(x)) from public.ff_shipments s, unnest(array[s.port_of_loading, s.origin, s.destination, s.fpod]) x),
  i as (select x::uuid k from unnest(p_ids) x where x ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' union
        select x from public.ff_shipments s, unnest(array[s.origin_port_id, s.destination_port_id, s.port_of_loading_id, s.fpod_port_id]) x),
  m as (select p.id from public.sea_ports p where not p.minor union select p.id from n join public.sea_ports p on upper(p.name) = n.k or upper(p.code) = n.k union select i.k from i)
  select p.id, p.name, p.code, p.country from m join public.sea_ports p on p.id = m.id order by p.id $f$;

create function public.sea_port_countries() returns table (country text) language sql stable set search_path = '' as $f$
  select distinct btrim(p.country) from public.sea_ports p where nullif(btrim(p.country), '') is not null order by 1 $f$;

revoke all on function public.sea_port_search(text, int, int), public.sea_ports_known(text[], text[]), public.sea_port_countries() from public, anon;
grant execute on function public.sea_port_search(text, int, int), public.sea_ports_known(text[], text[]), public.sea_port_countries() to authenticated;
notify pgrst, 'reload schema';
