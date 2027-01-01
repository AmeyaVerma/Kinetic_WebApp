-- 4081: Kinetic NVOCC. A booking an Admin named may have its Tax Invoice made before its papers are in. Only the Tax Invoice looks at this:
-- the booking, the lifecycle and the DO still show and need the papers. KYC, TDS, approval and payment rules stay.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4081) then raise exception '4081 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4078) then raise exception 'Run 4078 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4081: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4081, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

create table public.kl_tax_papers_later (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  allowed_by uuid not null, allowed_at timestamptz not null default now(), reason text not null);
alter table public.kl_tax_papers_later enable row level security;
revoke all on public.kl_tax_papers_later from public, anon, authenticated;

create function public._kl_tax_docs(p_booking uuid, p_party uuid) returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select case when m is null or not exists (select 1 from public.kl_tax_papers_later l where l.booking_id = p_booking) then m
    else m || jsonb_build_object('docs', '[]'::jsonb, 'missing',
      coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(m -> 'missing') with ordinality t(x, n) where not (m -> 'docs') @> jsonb_build_array(x)), '[]'::jsonb)) end
    from (select public._kl_docs_missing(p_booking, p_party) m) z
$f$;
revoke all on function public._kl_tax_docs(uuid, uuid) from public, anon, authenticated;

select pg_temp.swap('public.create_tax_invoice(uuid)', 'public._kl_docs_missing(inv.booking_id, inv.party_id)', 'public._kl_tax_docs(inv.booking_id, inv.party_id)');
select pg_temp.swap('public.rks_tax_invoice_check(uuid)', 'public._kl_docs_missing(i.booking_id, i.party_id)', 'public._kl_tax_docs(i.booking_id, i.party_id)');
select pg_temp.swap('public.invoice_docs_missing_many(uuid[])', 'public._kl_docs_missing(kl.booking_id, kl.party_id)', 'public._kl_tax_docs(kl.booking_id, kl.party_id)');
select pg_temp.swap('public.kl_docs_missing(uuid,uuid)', 'public._kl_docs_missing(p_booking, p_party)', 'public._kl_tax_docs(p_booking, p_party)');

-- asked for by an Admin on 1 Jan 2027
insert into public.kl_tax_papers_later (booking_id, allowed_by, reason)
select b.id, '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'Admin: make the Tax Invoice now, the papers follow'
  from public.bookings b where b.booking_ref = 'KLNVO2627000062' and public.kl_tenant(b.tenant_id);

insert into public._functions_before (migration, signature, body) values (4081, '(done)', 'select 1');
notify pgrst, 'reload schema';
