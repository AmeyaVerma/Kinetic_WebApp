-- 4121 (siddharth, 2 January 2027). Every port of the official UN list (UN/LOCODE, function 1: sea, river and canal ports) goes into the sea port master of RKS and of Kinetic, each its own copy. Fedrex is left alone.
-- The list is public/data/ports-un-locode.tsv (made by scripts/ports/make-ports.py), which the website serves. TWO STEPS, because the database fetches it itself:
--   1. select net.http_get('https://www.shippingdesk.in/data/ports-un-locode.tsv', timeout_milliseconds := 30000);      (run by itself; wait ten seconds)
--   2. this file. It takes the answer only if it is the same file to the letter (md5), so a half or changed file stops it.
-- A port that is there already (same code) is not added again and keeps its name; its other spellings are filled in, so Kinetic's "Genova" is also found as Genoa.
-- Missing codes and countries that are filled: Mombasa, ICD Embakasi (KEEMB) and ICD Tumb (INSAJ: "NAVKAR ICD/Umbergaon" in the UN list, INSAJ6 with Indian customs).
-- Undo: 4121_undo.sql. After 4120 and the website.
set local lock_timeout = '5s';
set local statement_timeout = '5min';
do $g$ begin
  if not exists (select 1 from public._functions_before where migration = 4120) then raise exception 'Run 4120 first. Nothing was changed.'; end if;
  if exists (select 1 from public._functions_before where migration = 4121) then raise exception '4121 has already been run. Nothing was changed.'; end if;
end $g$;
insert into public._functions_before (migration, signature, body) values (4121, '(done)', 'select 1');

create temp table un on commit drop as
  select split_part(l, E'\t', 1) code, split_part(l, E'\t', 2) name, split_part(l, E'\t', 3) country, nullif(split_part(l, E'\t', 4), '') other_names, split_part(l, E'\t', 5) = '0' minor
    from (select content from net._http_response where status_code = 200 and md5(content) = '2c9ca739aed12f3258f0b176ec84e80a' order by id desc limit 1) r, string_to_table(r.content, E'\n') l where l <> '';
create unique index on un (code);
create temp table co on commit drop as select id, company_kind kind from public.tenants where company_kind in ('rks', 'kinetic');
do $g$ begin
  if (select count(*) from un) <> 17551 then raise exception 'The list has not arrived, or it is not the one this file was made for. Run step 1 again, wait, then this. Nothing was changed.'; end if;
  if (select count(*) from co) <> 2 then raise exception 'RKS and Kinetic were not both found. Nothing was changed.'; end if;
end $g$;

-- what the rows that are changed held before
create table public._ports_4121_before as select p.id, p.code, p.country, p.other_names from public.sea_ports p where p.tenant_id in (select id from co);
alter table public._ports_4121_before enable row level security;
revoke all on public._ports_4121_before from public, anon, authenticated;

update public.sea_ports p set code = v.code, country = coalesce(nullif(btrim(p.country), ''), v.country)
  from (values ('MOMBASA', 'KEMBA', 'Kenya'), ('ICD EMBAKASI', 'KEEMB', 'Kenya'), ('ICD TUMB', 'INSAJ', 'India')) v(name, code, country)
 where p.tenant_id in (select id from co) and upper(btrim(p.name)) = v.name and nullif(btrim(p.code), '') is null
   and not exists (select 1 from public.sea_ports q where q.tenant_id = p.tenant_id and upper(q.code) = v.code);
-- the other spellings of a port that is there: the list's name for it and the list's other names, without the one it has
update public.sea_ports p set other_names = o.names
  from (select q.id, string_agg(x.n, ' | ' order by x.i) names from public.sea_ports q join un u on u.code = upper(q.code)
          cross join lateral unnest(array[u.name] || string_to_array(coalesce(u.other_names, ''), ' | ')) with ordinality x(n, i)
         where q.tenant_id in (select id from co) and q.other_names is null and x.n <> '' and lower(x.n) <> lower(q.name) group by q.id) o
 where p.id = o.id;
insert into public.sea_ports (tenant_id, name, code, country, other_names, minor, from_list)
  select co.id, u.name, u.code, u.country, u.other_names, u.minor, date '2027-01-02' from co cross join un u
   where not exists (select 1 from public.sea_ports p where p.tenant_id = co.id and upper(p.code) = u.code)
   order by u.code;

do $g$ declare r record; begin
  for r in select co.kind, (select count(*) from un u where not exists (select 1 from public.sea_ports p where p.tenant_id = co.id and upper(p.code) = u.code)) missing,
                  (select string_agg(x.name, ', ') from (select upper(btrim(p.name)) name from public.sea_ports p where p.tenant_id = co.id group by 1 having count(*) > 1 and bool_or(p.from_list is not null)) x) twice from co loop
    if r.missing > 0 then raise exception '%: % ports did not go in. Nothing was changed.', r.kind, r.missing; end if;
    if r.twice is not null then raise exception '%: a new port has the name of another one: %. Nothing was changed.', r.kind, r.twice; end if;
  end loop;
end $g$;
analyze public.sea_ports;
select t.company_kind, count(*) ports, count(*) filter (where p.from_list is not null) added, count(distinct p.country) countries, count(*) filter (where p.code is null) no_code from public.sea_ports p join public.tenants t on t.id = p.tenant_id group by 1;
