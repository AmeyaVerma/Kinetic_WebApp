/* Siddharth, 24 Dec: "add 3,4": the line overcharge catcher and the return countdown per container. This part adds the new pieces; 3100 connects them to the lists and alerts. */
alter table public.ff_containers add column if not exists return_by date;
comment on column public.ff_containers.return_by is 'The line''s last day to return the empty, as printed for this container on its DO (24 Dec).';

/* What stands out on a line's invoice against its earlier ones: same line, same port, same container size. Ocean freight is left to the buy check; storage and detention run by days. */
create or replace function public._line_charge_notes(p_tenant uuid, p_vendor text, p_charges jsonb, p_ff uuid, p_booking uuid, p_doc uuid, p_before timestamptz, p_show boolean) returns text[] language plpgsql stable security definer set search_path to 'public' as $$
declare v_out text[] := '{}'; v_n int; v_size text; v_port text; v_v text := public._bl_tight(p_vendor); v_prior int; r record; h record; m text;
begin
  if v_v is null or jsonb_typeof(p_charges) <> 'array' then return v_out; end if;
  if p_ff is not null then
    select nullif(count(*), 0), case when count(distinct left(btrim(size_type), 2)) = 1 then min(left(btrim(size_type), 2)) end into v_n, v_size from public.ff_containers where ff_shipment_id = p_ff;
    select public._bl_tight(destination) into v_port from public.ff_shipments where id = p_ff;
  elsif p_booking is not null then select nullif(count(*), 0) into v_n from public.containers where booking_id = p_booking; end if;
  select count(distinct coalesce(d.ff_shipment_id, d.booking_id)) into v_prior from public.sales_purchase_docs d left join public.ff_shipments s on s.id = d.ff_shipment_id
   where d.tenant_id = p_tenant and d.removed_at is null and d.id is distinct from p_doc and d.created_at < coalesce(p_before, now()) and public._bl_tight(d.vendor) = v_v and jsonb_array_length(case jsonb_typeof(d.inv_read -> 'charges') when 'array' then d.inv_read -> 'charges' else '[]' end) > 0
     and coalesce(d.ff_shipment_id, d.booking_id) is distinct from coalesce(p_ff, p_booking) and public._bl_tight(s.destination) is not distinct from v_port;
  for r in select x ->> 'name' n, x ->> 'cur' cur, max((x ->> 'rate')::numeric) rate, sum((x ->> 'qty')::numeric) qty, max((x ->> 'qty')::numeric) one from jsonb_array_elements(p_charges) x where nullif(x ->> 'rate', '') is not null group by 1, 2 loop
    if v_n is not null and r.one > v_n and r.n !~* 'STORAGE|DETENTION|DEMURRAGE|GROUND ?RENT|DAY' then
      v_out := v_out || format('%s is charged for %s; the booking has %s container%s.', r.n, trim(to_char(r.one, 'FM999990.##'), '.'), v_n, case when v_n = 1 then '' else 's' end); end if;
    if r.n ~* '(OCEAN|SEA|BASIC) ?FREIGHT|STORAGE|DETENTION|DEMURRAGE|GROUND ?RENT' then continue; end if;
    select (y ->> 'rate')::numeric rate, coalesce(s.ref, b.booking_ref) ref, coalesce(d.inv_date, d.created_at::date) dt into h
      from public.sales_purchase_docs d cross join lateral jsonb_array_elements(case jsonb_typeof(d.inv_read -> 'charges') when 'array' then d.inv_read -> 'charges' else '[]' end) y
      left join public.ff_shipments s on s.id = d.ff_shipment_id left join public.bookings b on b.id = d.booking_id
     where d.tenant_id = p_tenant and d.removed_at is null and d.id is distinct from p_doc and d.created_at < coalesce(p_before, now()) and public._bl_tight(d.vendor) = v_v and y ->> 'cur' is not distinct from r.cur
       and (select array_agg(w order by w) from unnest(public._charge_words(y ->> 'name')) w) = (select array_agg(w order by w) from unnest(public._charge_words(r.n)) w)
       and public._bl_tight(s.destination) is not distinct from v_port
       and (v_size is null or s.id is null or not exists (select 1 from public.ff_containers c where c.ff_shipment_id = s.id and left(btrim(c.size_type), 2) <> v_size))
     order by coalesce(d.inv_date, d.created_at::date) desc, d.created_at desc limit 1;
    m := case r.cur when 'INR' then '₹' else r.cur || ' ' end;
    if h.rate is not null and r.rate > h.rate + 0.009 then
      v_out := v_out || case when p_show then format('%s is %s%s each; the last time it was %s%s (%s, %s). That is %s%s more on this invoice.', r.n, m, public._inr_text(r.rate), m, public._inr_text(h.rate), h.ref, to_char(h.dt, 'DD Mon'), m, public._inr_text((r.rate - h.rate) * r.qty)) else format('%s is higher than this line''s last invoice.', r.n) end;
    elsif h.rate is null and v_prior >= 3 and not exists (select 1 from public.sales_purchase_docs d cross join lateral jsonb_array_elements(case jsonb_typeof(d.inv_read -> 'charges') when 'array' then d.inv_read -> 'charges' else '[]' end) y
          where d.tenant_id = p_tenant and d.removed_at is null and d.id is distinct from p_doc and d.created_at < coalesce(p_before, now()) and public._bl_tight(d.vendor) = v_v and public._charge_same(public._charge_words(y ->> 'name'), public._charge_words(r.n))) then
      v_out := v_out || format('%s is new: %s has not charged it on your last %s bookings.', r.n, p_vendor, v_prior); end if;
  end loop;
  return v_out;
end $$;

create or replace function public.purchase_rate_check(p_ff uuid, p_booking uuid, p_vendor text, p_charges jsonb, p_doc uuid default null) returns text[] language plpgsql stable security definer set search_path to 'public' as $$
declare v text := p_vendor;
begin
  if not (public._purchase_doc_may_add() or public._purchase_doc_may_open()) then raise exception 'You cannot upload purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  if jsonb_array_length(case jsonb_typeof(p_charges) when 'array' then p_charges else '[]' end) > 200 then return '{}'; end if;
  if p_ff is not null and not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id()) then return '{}'; end if;
  return public._line_charge_notes(public.auth_tenant_id(), v, p_charges, p_ff, p_booking, p_doc, null, public._purchase_doc_may_open());
end $$;

/* The last day of each container, from its DO or typed. */
create or replace function public.container_return_dates(p_ff uuid, p_dates jsonb) returns int language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.can('rb.container.use') or public.can('rb.shipment.use')) then raise exception 'You do not have access to change containers. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege'; end if;
  update public.ff_containers c set return_by = z.d from (select public._bl_tight(x ->> 'no') no, max((x ->> 'valid')::date) d from jsonb_array_elements(p_dates) x where x ->> 'valid' ~ '^\d{4}-\d{2}-\d{2}$' group by 1) z
   where c.ff_shipment_id = p_ff and public._bl_tight(c.container_no) = z.no and c.return_by is distinct from z.d and z.d between current_date - 400 and current_date + 400;
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function public._line_charge_notes(uuid, text, jsonb, uuid, uuid, uuid, timestamptz, boolean) from public, anon, authenticated;
revoke execute on function public.purchase_rate_check(uuid, uuid, text, jsonb, uuid), public.container_return_dates(uuid, jsonb) from public, anon;
grant execute on function public.purchase_rate_check(uuid, uuid, text, jsonb, uuid), public.container_return_dates(uuid, jsonb) to authenticated;
