-- 3390 (RKS audit F64). A booking's gross weight, net weight and packages follow its containers only when EVERY container has the figure. Before, a part-filled
-- list replaced the booking's total (RKSF2627000025 showed gross 97,240 kg against net 1,19,600 kg because one of five containers had no weight).
-- Nothing is written when nothing changes, so History gets no empty lines. A net weight above the gross weight is refused. RKS only; Kinetic freight stays as it was.
create or replace function public.ff_container_totals() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid := coalesce(new.ff_shipment_id, old.ff_shipment_id); s public.ff_shipments%rowtype; v_pk numeric; v_net numeric; v_gr numeric; v_cnt int; n_pk int; n_net int; n_gr int; v_all int; v_rks boolean;
        w_pk text; w_net numeric; w_gr text;
begin
  select * into s from public.ff_shipments where id = v_id;
  if not found or not public.ff_rules_tenant(s.tenant_id) then return null; end if;
  v_rks := public.is_rks_tenant(s.tenant_id);
  select count(*), coalesce(sum(k), 0), coalesce(sum(net_weight_kg), 0), coalesce(sum(gross_weight_kg), 0), count(*) filter (where k > 0), count(*) filter (where net_weight_kg > 0), count(*) filter (where gross_weight_kg > 0)
    into v_cnt, v_pk, v_net, v_gr, n_pk, n_net, n_gr
    from (select c.*, nullif(regexp_replace(coalesce(c.packages, ''), '[^0-9.]', '', 'g'), '')::numeric k from public.ff_containers c where c.ff_shipment_id = v_id) x;
  -- the containers the booking says it has: a list of 3 rows on a booking of 5 is part-filled too
  v_all := case when v_rks then greatest(v_cnt, coalesce(left(nullif(regexp_replace(coalesce(s.number_of_containers, ''), '[^0-9]', '', 'g'), ''), 4)::int, 0)) else 1 end;
  w_pk := case when v_cnt > 0 and v_pk > 0 and n_pk >= v_all then v_pk::text else s.packages end;
  w_net := case when v_cnt > 0 and v_net > 0 and n_net >= v_all then v_net else s.net_weight_kg end;
  w_gr := case when v_cnt > 0 and v_gr > 0 and n_gr >= v_all then v_gr::text else s.gross_weight_kg end;
  -- the total of the containers never leaves the booking with a net above its gross: the figure already there stays until a person looks
  if v_rks and w_net > public._kg(w_gr) and (w_net is distinct from s.net_weight_kg or w_gr is distinct from s.gross_weight_kg) then w_net := s.net_weight_kg; w_gr := s.gross_weight_kg; end if;
  if (w_pk, w_net, w_gr) is not distinct from (s.packages, s.net_weight_kg, s.gross_weight_kg) then return null; end if;
  perform set_config('app.container_totals', '1', true);
  update public.ff_shipments set packages = w_pk, net_weight_kg = w_net, gross_weight_kg = w_gr where id = v_id;
  perform set_config('app.container_totals', '', true);
  return null;
end $$;
-- "1,19,600 kg" or "1,30,000 KGS." as a number, or null
create or replace function public._kg(p text) returns numeric language sql immutable set search_path to 'public' as $$
  select case when x ~ '^[0-9]+(\.[0-9]+)?$' then x::numeric end from (select btrim(regexp_replace(coalesce(p, ''), '[^0-9.]', '', 'g'), '.') x) q
$$;
revoke all on function public._kg(text) from public, anon;
grant execute on function public._kg(text) to authenticated, service_role;

create or replace function public.guard_ff_net_gross() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_rks_tenant(new.tenant_id) or coalesce(current_setting('app.container_totals', true), '') = '1' then return new; end if;
  if tg_op = 'UPDATE' and new.net_weight_kg is not distinct from old.net_weight_kg and new.gross_weight_kg is not distinct from old.gross_weight_kg then return new; end if;
  if new.net_weight_kg > public._kg(new.gross_weight_kg) then
    raise exception 'The net weight (% kg) cannot be more than the gross weight (% kg).', trim(to_char(new.net_weight_kg, 'FM999999990.###'), '.'), trim(to_char(public._kg(new.gross_weight_kg), 'FM999999990.###'), '.') using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_ff_net_gross() from public, anon;
drop trigger if exists ac_guard_ff_net_gross on public.ff_shipments;
create trigger ac_guard_ff_net_gross before insert or update of gross_weight_kg, net_weight_kg on public.ff_shipments for each row execute function public.guard_ff_net_gross();
