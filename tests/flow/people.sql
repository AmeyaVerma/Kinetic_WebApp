-- The tools of the day: run a step as a person, and say whether it went as it must. {name} in a step stands for a value kept earlier.
create schema if not exists flow;
create table if not exists flow.kept (k text primary key, v text);
create table if not exists flow.people (who text primary key, id uuid, name text);
truncate flow.people;
insert into flow.people select x.who, p.id, p.name from (values ('Sudarshan', 'Sudarshan%'), ('Chitra', 'Chitra%'), ('Dhananjay', 'Dhananjay%'), ('Siddharth', 'Siddharth%'),
  ('Capt', 'Capt.%Khurana%'), ('Seema', 'Seema%'), ('Ameya', 'Ameya%')) x(who, n) join public.profiles p on p.name like x.n and p.status = 'Active';

create or replace function flow.keep(p_k text, p_v text) returns void language sql as $$ insert into flow.kept values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create or replace function flow.val(p_k text) returns text language sql stable as $$ select v from flow.kept where k = p_k $$;
create or replace function flow.fill(p text) returns text language plpgsql as $$
declare r record; begin
  for r in select k, v from flow.kept loop p := replace(p, '{' || r.k || '}', coalesce(r.v, '')); end loop;
  if p ~ '\{[a-z_0-9]+\}' then raise exception 'nothing kept under %', substring(p from '\{[a-z_0-9]+\}'); end if;
  return p;
end $$;
-- run one statement as a person in the company of {tenant}; gives back what it answered, or the refusal
create or replace function flow.go(p_who text, p_sql text, out ok boolean, out said text) language plpgsql as $$
declare u uuid; begin
  select id into u from flow.people where who = p_who;
  if u is null then raise exception 'unknown person %', p_who; end if;
  update public.profiles set active_tenant_id = flow.val('tenant')::uuid where id = u and active_tenant_id is distinct from flow.val('tenant')::uuid;
  begin
    p_sql := flow.fill(p_sql);
    perform set_config('app.auth_tenant_c', '', true), set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true);
    execute p_sql into said;
    ok := true;
  exception when others then ok := false; said := sqlerrm; end;
  perform set_config('role', session_user, true), set_config('request.jwt.claims', '', true), set_config('app.auth_tenant_c', '', true);
end $$;
-- must be allowed; p_keep keeps the answer, p_like checks it
create or replace function flow.does(p_who text, p_what text, p_sql text, p_keep text default null, p_like text default null) returns text language plpgsql as $$
declare r record; begin
  r := flow.go(p_who, p_sql);
  if not r.ok then return format('FAIL %s, %s: refused: %s', p_who, p_what, r.said); end if;
  if p_keep is not null then perform flow.keep(p_keep, r.said); end if;
  if p_like is not null and coalesce(r.said, '(nothing)') not like flow.fill(p_like) then return format('FAIL %s, %s: got %s, not %s', p_who, p_what, coalesce(r.said, '(nothing)'), flow.fill(p_like)); end if;
  return format('ok   %s: %s', p_who, p_what);
end $$;
-- must be refused, in words the person can act on
create or replace function flow.refused(p_who text, p_what text, p_sql text, p_like text) returns text language plpgsql as $$
declare r record; begin
  r := flow.go(p_who, p_sql);
  if r.ok then return format('FAIL %s, %s: was allowed (%s)', p_who, p_what, r.said); end if;
  if r.said not like flow.fill(p_like) then return format('FAIL %s, %s: read "%s", not "%s"', p_who, p_what, r.said, flow.fill(p_like)); end if;
  if r.said ~ '(violates|constraint|column|relation|function|null value|syntax|permission denied|row-level)' then return format('FAIL %s, %s: not in plain words: %s', p_who, p_what, r.said); end if;
  return format('ok   %s cannot %s. Reads: %s', p_who, p_what, r.said);
end $$;
-- look at something as the database itself
create or replace function flow.look(p_what text, p_sql text, p_like text) returns text language plpgsql as $$
declare v text; begin execute flow.fill(p_sql) into v;
  if coalesce(v, '(nothing)') like flow.fill(p_like) then return format('ok   %s', p_what); end if;
  return format('FAIL %s: is %s, not %s', p_what, coalesce(v, '(nothing)'), flow.fill(p_like));
end $$;
-- a made-up customer of Maharashtra with a GSTIN whose check digit is right, and every KYC paper
create or replace function flow.gstin(p_mid text) returns text language sql as $$ select '27' || p_mid || '1Z' || c from regexp_split_to_table('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', '') c where public._gstin_ok('27' || p_mid || '1Z' || c) limit 1 $$;
-- a container number whose check digit is right
create or replace function flow.box(p text) returns text language sql immutable as $$
  select p || (sum((case when x ~ '[0-9]' then x::int else (array[10,12,13,14,15,16,17,18,19,20,21,23,24,25,26,27,28,29,30,31,32,34,35,36,37,38])[ascii(x) - 64] end) * (1 << (n - 1)::int)) % 11 % 10)::text
    from regexp_split_to_table(p, '') with ordinality q(x, n) $$;
-- just say what happened (the two Kinetic runs are compared word for word); ids and clock times are taken out
create or replace function flow.tells(p_who text, p_what text, p_sql text, p_keep text default null) returns text language plpgsql as $$
declare r record; begin
  r := flow.go(p_who, p_sql);
  if r.ok and p_keep is not null then perform flow.keep(p_keep, r.said); end if;
  return format('ok   %s, %s: %s', p_who, p_what, case when r.ok then 'done: ' else 'refused: ' end
    || regexp_replace(regexp_replace(coalesce(r.said, '-'), '[0-9a-f]{8}-[0-9a-f-]{27}', '#', 'g'), '\d{4}-\d\d-\d\d[T ]\d\d:\d\d[^"]*', '(time)', 'g'));
end $$;
