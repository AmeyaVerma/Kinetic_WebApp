-- A second run stops here and changes nothing; 4077_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4077 and signature = '(done)') then raise exception '4077 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
-- 4077 (siddharth, 31 Dec 2026): "Who to call today" beside the Sales lists. For each customer of the open company: the days their shipments sailed, their lanes, their containers and
-- who to ring. The website works out from it who has gone quiet against their own rhythm. Reads only, no amounts, Admins only, and only the company that is open.
create function public.who_to_call() returns table (party_id uuid, name text, sailed date[], boxes integer, lanes jsonb, person text, phone text, email text)
language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id();
begin
  if t is null or not public.is_admin() or public._portal_fenced() then raise exception 'Only an Admin can read this.' using errcode = 'insufficient_privilege'; end if;
  return query
  with b as (
    select coalesce(s.booking_party_id::text, nullif(s.customer_id, '')) pid, s.customer_name nm, (coalesce(s.pol_etd, s.created_at) at time zone 'Asia/Kolkata')::date d,
           coalesce(nullif(s.port_of_loading, ''), s.origin) pol, s.destination pod, coalesce(substring(s.number_of_containers from '\d{1,3}')::int, 0) n
      from public.ff_shipments s where s.tenant_id = t and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled'
    union all
    select b.booking_party_id::text, b.booking_party_name, (coalesce(b.etd, b.created_at) at time zone 'Asia/Kolkata')::date, b.pol, b.pod, coalesce(substring(b.container_qty::text from '\d{1,3}')::int, 0)
      from public.bookings b where b.tenant_id = t and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false) and coalesce(b.workflow_status, '') <> 'Cancelled'),
  p as (
    select b.*, k.id kid, coalesce(nullif(btrim(k.legal_name), ''), nullif(btrim(k.display_name), ''), btrim(b.nm)) who, k.is_self
      from b left join public.parties o on o.id::text = b.pid and o.tenant_id = t left join public.parties k on k.id = coalesce(o.merged_into, o.id) and k.tenant_id = t),
  g as (
    select coalesce(p.kid::text, upper(p.who)) g, p.* from p where coalesce(p.who, '') <> '' and not coalesce(p.is_self, false)),
  l as (
    select x.g, jsonb_agg(x.lane order by x.c desc, x.lane) ls from (
      select g.g, initcap(btrim(split_part(g.pol, '(', 1))) || ' to ' || initcap(btrim(split_part(g.pod, '(', 1))) lane, count(*) c, row_number() over (partition by g.g order by count(*) desc, 1) r
        from g where btrim(coalesce(g.pol, '')) <> '' and btrim(coalesce(g.pod, '')) <> '' group by 1, 2) x where x.r <= 4 group by x.g)
  select z.kid, z.who, z.ds, z.n, coalesce(l.ls, '[]'), a.name, coalesce(nullif(btrim(a.contact_number), ''), nullif(btrim(k.phone), '')), coalesce(nullif(btrim(a.email), ''), nullif(btrim(k.email), ''))
    from (select g.g, (array_agg(g.kid))[1] kid, max(g.who) who, array_agg(distinct g.d order by g.d) ds, sum(g.n)::int n from g group by g.g) z
    left join l on l.g = z.g left join public.parties k on k.id = z.kid
    left join lateral (select w.name, w.contact_number, w.email from public.party_authorized_persons w where w.party_id = z.kid and w.tenant_id = t order by w.is_primary desc nulls last, (nullif(btrim(w.contact_number), '') is null), w.created_at limit 1) a on true
   order by z.who;
end $f$;
comment on function public.who_to_call() is 'Customers of the open company with the days they sailed, lanes, containers and contact. Admins only.';
revoke all on function public.who_to_call() from public, anon;
grant execute on function public.who_to_call() to authenticated;
insert into public._functions_before (migration, signature, body) values (4077, '(done)', 'select 1');
notify pgrst, 'reload schema';
