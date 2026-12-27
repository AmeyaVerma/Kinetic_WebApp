-- A second run stops here and changes nothing; 4004_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4004 and signature = '(done)') then raise exception '4004 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4004 (27 Dec 2026): RKS, Local charges: what each shipping line charges us, per POL and POD (Siddharth: "the lines booking data for local charges per pod-pol").
-- line_charges_list: read from the lines' LOCAL invoices uploaded on the bookings (sales_purchase_docs.inv_read: name, quantity, rate, currency). Nothing is typed or guessed:
--   * one route = line + POL + POD + import or export; every route we have a booking on is listed, also when no line invoice is there yet;
--   * one charge = the same words (_charge_words), container size and currency: the rate of the newest invoice, the lowest and highest seen, on how many invoices, and the booking it was last on;
--   * per BL when this line charged it once on a booking of several containers, else per container;
--   * "on" of "of" bookings: on-carriage or toll come on some bookings only, so the page adds up only what came on every booking; storage, detention, damage and the like always stand apart;
--   * an invoice that could not be read is counted, so a gap is seen as a gap.
-- Rights: as the page (_lc_view: Admins and the one named right). RKS only. The buy typed on a booking is not read here. Nothing is written.
create or replace function public.line_charges_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public._lc_view();
begin
  if not public.is_rks_tenant(v_t) then return '[]'; end if;
  return coalesce((
    with s as (
      select f.id, f.ref, coalesce(nullif(btrim(f.line_name), ''), 'No line') line, coalesce(nullif(btrim(f.port_of_loading), ''), nullif(btrim(f.origin), '')) pol, nullif(btrim(f.destination), '') pod, coalesce(f.booking_type, 'Import') dir,
             (select count(*) from public.ff_containers c where c.ff_shipment_id = f.id) boxes,
             (select case when count(distinct c.size_type) = 1 then min(c.size_type) end from public.ff_containers c where c.ff_shipment_id = f.id) size
        from public.ff_shipments f where f.tenant_id = v_t and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.workflow_status, '') <> 'Cancelled'
         and coalesce(nullif(btrim(f.line_name), ''), nullif(btrim(f.port_of_loading), ''), nullif(btrim(f.origin), ''), nullif(btrim(f.destination), '')) is not null),
    d as ( -- one paper once, however often it was uploaded
      select distinct on (x.ff_shipment_id, coalesce(public._bl_tight(x.vendor_invoice_no), x.id::text)) x.id, x.ff_shipment_id, coalesce(x.inv_date, (x.created_at at time zone 'Asia/Kolkata')::date) dt, x.created_at,
             case jsonb_typeof(x.inv_read -> 'charges') when 'array' then x.inv_read -> 'charges' else '[]' end charges
        from public.sales_purchase_docs x where x.tenant_id = v_t and x.removed_at is null and x.kind = 'local' and x.ff_shipment_id is not null
       order by x.ff_shipment_id, coalesce(public._bl_tight(x.vendor_invoice_no), x.id::text), jsonb_typeof(x.inv_read -> 'charges' -> 0) is null, x.created_at desc),
    c0 as (
      select s.id ff, s.line, s.pol, s.pod, s.dir, s.ref, s.boxes, s.size, d.id doc, d.dt, d.created_at, upper(btrim(y ->> 'name')) name, coalesce(y ->> 'cur', 'INR') cur, (y ->> 'rate')::numeric rate, (y ->> 'qty')::numeric qty,
             coalesce((select string_agg(w, ' ' order by w) from unnest(public._charge_words(y ->> 'name')) w), upper(btrim(y ->> 'name'))) k,
             upper(y ->> 'name') ~ 'STORAGE|DETENTION|DEMURRAGE|GROUND ?RENT|DAMAGE|ADDITIONAL|OVER ?WEIGHT|AMEND|LATE|WASHING|CLEANING|REPAIR' rare
        from d join s on s.id = d.ff_shipment_id cross join lateral jsonb_array_elements(d.charges) y where nullif(y ->> 'rate', '') is not null and nullif(btrim(y ->> 'name'), '') is not null),
    c as (select c0.*, bool_or(qty = 1 and boxes > 1 and not rare) over (partition by line, k) per_bl from c0),
    m as (select line, pol, pod, dir, count(distinct ff) n from c where not rare group by 1, 2, 3, 4),
    g as (
      select line, pol, pod, dir, k, per_bl, bool_or(rare) rare, case when not per_bl then size end size, cur, (array_agg(name order by dt desc, created_at desc))[1] name, (array_agg(rate order by dt desc, created_at desc))[1] rate, min(rate) low, max(rate) high,
             count(distinct ff) on_n, max(dt) last_on, (array_agg(ref order by dt desc, created_at desc))[1] last_ref
        from c group by line, pol, pod, dir, k, per_bl, case when not per_bl then size end, cur),
    r as (select line, pol, pod, dir, count(*) bookings from s group by 1, 2, 3, 4),
    p as (select s.line, s.pol, s.pod, s.dir, count(*) filter (where jsonb_array_length(d.charges) > 0) read, count(*) filter (where jsonb_array_length(d.charges) = 0) unread, max(d.dt) filter (where jsonb_array_length(d.charges) > 0) last_on
            from d join s on s.id = d.ff_shipment_id group by 1, 2, 3, 4)
    select jsonb_agg(jsonb_build_object('line', r.line, 'pol', r.pol, 'pod', r.pod, 'dir', r.dir, 'bookings', r.bookings, 'read', coalesce(p.read, 0), 'unread', coalesce(p.unread, 0), 'last_on', p.last_on,
             'charges', coalesce((select jsonb_agg(jsonb_build_object('name', g.name, 'size', g.size, 'cur', g.cur, 'rate', g.rate, 'low', g.low, 'high', g.high, 'on', g.on_n, 'of', m.n, 'last_on', g.last_on, 'last_ref', g.last_ref,
                 'per', case when g.per_bl then 'bl' else 'container' end, 'rare', g.rare) order by g.per_bl, g.name)
                from g left join m on m.line = g.line and m.pol is not distinct from g.pol and m.pod is not distinct from g.pod and m.dir = g.dir where g.line = r.line and g.pol is not distinct from r.pol and g.pod is not distinct from r.pod and g.dir = r.dir), '[]')) order by p.last_on desc nulls last, r.bookings desc, r.line, r.pol)
      from r left join p on p.line = r.line and p.pol is not distinct from r.pol and p.pod is not distinct from r.pod and p.dir = r.dir), '[]');
end $$;
revoke all on function public.line_charges_list() from public, anon;
grant execute on function public.line_charges_list() to authenticated;

insert into public._functions_before (migration, signature, body) values (4004, '(done)', 'select 1');
notify pgrst, 'reload schema';
