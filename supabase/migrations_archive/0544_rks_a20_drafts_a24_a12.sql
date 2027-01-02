-- 0544 (RKS 10 Dec spec, A20 + A24 + A12).
-- A20: rks_booking_drafts holds a New booking that is "Not yet confirmed". It is its own table, so it can never be counted by a report, a KPI or a list of
--      bookings, and it never takes a booking number: the number is given only when Confirm creates the real booking. A person sees their own drafts; an Admin sees all of the company's.
-- A24: rks_cost_estimate, Admin only: the average profit in USD of the last 5 closed bookings for the same customer and the same lane (POL to POD).
--      Fewer than 3 such bookings returns "not enough history". Reads the same sell and vendor-bill rows as the Profit report; nobody else can call it.
-- A12: rks_lane_memory, Admin only: the last five bookings for the same customer and the same POL to POD as a given booking, with sell and buy in USD.
create table if not exists public.rks_booking_drafts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  created_by uuid not null default auth.uid(),
  created_by_name text,
  title text not null default 'New booking',
  step integer not null default 1,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.rks_booking_drafts enable row level security;
drop policy if exists rks_booking_drafts_rw on public.rks_booking_drafts;
create policy rks_booking_drafts_rw on public.rks_booking_drafts for all to authenticated
  using (tenant_id = public.auth_tenant_id() and (created_by = auth.uid() or public.is_admin()))
  with check (tenant_id = public.auth_tenant_id() and (created_by = auth.uid() or public.is_admin()));
grant select, insert, update, delete on public.rks_booking_drafts to authenticated;

create or replace function public.rks_cost_estimate(p_party uuid, p_pol uuid, p_pod uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); n int; avg_p numeric; first_d date;
begin
  if not public.is_admin() or v_t is null or not exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%') then return null; end if;
  with last5 as (select f.id, f.created_at from public.ff_shipments f
                  where f.tenant_id = v_t and f.booking_party_id = p_party and f.port_of_loading_id = p_pol and f.destination_port_id = p_pod
                    and f.lc_closed and f.deleted_at is null and not f.is_test and f.parent_id is null order by f.created_at desc limit 5),
  s as (select i.ff_shipment_id as fid, sum(case when l.currency = 'USD' then x.sgn * l.qty * l.rate else 0 end) as v
          from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
          cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) x
         where i.tenant_id = v_t and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and x.sgn <> 0 group by 1),
  c as (select b.ff_shipment_id as fid, sum(case when b.currency = 'USD' then b.amount else 0 end) as v from public.vendor_bills b
         where b.tenant_id = v_t and b.status <> 'Rejected' group by 1)
  select count(*), avg(coalesce(s.v, 0) - coalesce(c.v, 0)), min(l5.created_at)::date into n, avg_p, first_d
    from last5 l5 left join s on s.fid = l5.id left join c on c.fid = l5.id;
  if n < 3 then return jsonb_build_object('n', n, 'enough', false); end if;
  return jsonb_build_object('n', n, 'enough', true, 'avg_profit_usd', round(avg_p, 0), 'since', first_d, 'days', (now()::date - first_d));
end $$;

create or replace function public.rks_lane_memory(p_ff uuid) returns table (ff_id uuid, ref text, created_on date, sell_usd numeric, buy_usd numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); me public.ff_shipments%rowtype;
begin
  if not public.is_admin() or v_t is null then return; end if;
  select * into me from public.ff_shipments where id = p_ff and tenant_id = v_t;
  if not found or me.booking_party_id is null or me.port_of_loading_id is null or me.destination_port_id is null then return; end if;
  return query
  with last5 as (select f.id, f.ref as r, f.created_at from public.ff_shipments f
                  where f.tenant_id = v_t and f.id <> me.id and f.booking_party_id = me.booking_party_id and f.port_of_loading_id = me.port_of_loading_id and f.destination_port_id = me.destination_port_id
                    and f.deleted_at is null and not f.is_test and f.parent_id is null order by f.created_at desc limit 5),
  s as (select i.ff_shipment_id as fid, sum(case when l.currency = 'USD' then x.sgn * l.qty * l.rate else 0 end) as v
          from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
          cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) x
         where i.tenant_id = v_t and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and x.sgn <> 0 group by 1),
  c as (select b.ff_shipment_id as fid, sum(case when b.currency = 'USD' then b.amount else 0 end) as v from public.vendor_bills b
         where b.tenant_id = v_t and b.status <> 'Rejected' group by 1)
  select l5.id, l5.r, l5.created_at::date, coalesce(s.v, 0), coalesce(c.v, 0) from last5 l5 left join s on s.fid = l5.id left join c on c.fid = l5.id order by l5.created_at desc;
end $$;
revoke all on function public.rks_cost_estimate(uuid, uuid, uuid) from public, anon;
revoke all on function public.rks_lane_memory(uuid) from public, anon;
grant execute on function public.rks_cost_estimate(uuid, uuid, uuid) to authenticated;
grant execute on function public.rks_lane_memory(uuid) to authenticated;
