-- 3394 (RKS audit F88). The small faults that live in the database:
--  * "Detention has started" / "past the last day" is marked read, and says so, once the last late container of that notice is entered as back. Nothing is deleted.
--  * Undo on a step that is already unticked does nothing instead of giving an error.
--  * "No exchange rate entered today" also reaches the person who enters it (the right it asked for does not exist).
--  * the note that compares a line's freight invoice with the booking uses "Payable to line" first, as Funds and Profit do, and the buy only when it is empty.
--  * printed wording on a BL ("As stated by shipper", "Shipper's load stow and count", "& Voy No", "Continued on attached ...") is not a value, also for the commodity.
--  * a new invoice saved without a date takes today's date in India, not in London.
create or replace function public.detention_notice_back() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_ref text;
begin
  if new.empty_dropoff_on is null or old.empty_dropoff_on is not null or not public.is_rks_tenant(new.tenant_id) then return null; end if;
  -- as long as another container of this booking is late the notice stays
  if exists (select 1 from public._container_days(new.tenant_id, false, new.ff_shipment_id) d where d.returned_on is null and d.last_day < (now() at time zone 'Asia/Kolkata')::date) then return null; end if;
  update public.notifications n set read_at = now(), title = 'Returned: ' || n.title
   where n.tenant_id = new.tenant_id and n.type = 'detention_started' and n.read_at is null and n.link in ('/mnr-tracking/' || new.ff_shipment_id, '/freight/' || new.ff_shipment_id) and n.title not like 'Returned: %';
  return null;
end $$;
revoke all on function public.detention_notice_back() from public, anon, authenticated;
drop trigger if exists zz_detention_notice_back on public.ff_containers;
create trigger zz_detention_notice_back after update of empty_dropoff_on on public.ff_containers for each row execute function public.detention_notice_back();
create index if not exists notifications_link_idx on public.notifications (tenant_id, link) where type = 'detention_started' and read_at is null;

create or replace function public._bl_heading(p text) returns boolean language sql immutable set search_path to 'public' as $$
  select coalesce(p, '') ~* '\mOTHER THAN\M|\mPLACE OF (FINAL )?(DELIVERY|RECEIPT)\M|\mPORT OF (LOADING|DISCHARGE)\M|\mCOMBINED TRANS|\mON[- ]CARRIERS?\M|\mSEE CLAUSE|\mINSERT NAME\M|^\s*X{4,}\s*$|DESCRIPTION OF (GOODS|PACKAGES)|^\s*(TARE|GROSS WEIGHT|NET WEIGHT|OFFICE)\s*$'
      or coalesce(p, '') ~* '\mAS (STATED|DECLARED|FURNISHED) BY (THE )?SHIPPER|SHIPPER\s*''?\s*S LOAD|^\s*&?\s*VOY(AGE)?\.?\s*NO\M|\mCONTINUED ON ATTACHED\M|\mATTACHED BILL OF LADING RIDER\M'
$$;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.undo_ff_tick(uuid,uuid)', $a$  if not found then raise exception 'There is nothing to undo.' using errcode = 'no_data_found'; end if;$a$, $b$  if not found then
    if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and tenant_id = public.auth_tenant_id()) then return; end if; -- 3394: already unticked, which is what Undo wants
    raise exception 'There is nothing to undo.' using errcode = 'no_data_found';
  end if;$b$],
    array['public.rks_warnings()', $a$public.can('home.fx_rate'))$a$, $b$public.fx_can_edit())$b$],
    array['public._purchase_buy_note(uuid)', $a$b as (select distinct coalesce(a.currency, 'USD') cur, a.buy_rate from d join public.ff_agent_rates a on a.ff_shipment_id = d.ff where a.buy_rate > 0)$a$,
      $b$b as (select distinct coalesce(a.currency, 'USD') cur, case when a.line_paid_rate > 0 then a.line_paid_rate else a.buy_rate end buy_rate, a.line_paid_rate > 0 own from d join public.ff_agent_rates a on a.ff_shipment_id = d.ff where a.line_paid_rate > 0 or a.buy_rate > 0)$b$],
    array['public._purchase_buy_note(uuid)', $a$'The line charged %s %s per container; the buy is %s.', f.cur, trim(to_char(f.rate, 'FM999,999,990.##'), '.'),$a$,
      $b$'The line charged %s %s per container; %s is %s.', f.cur, trim(to_char(f.rate, 'FM999,999,990.##'), '.'), case when (select bool_and(own) from b) then 'the rate payable to the line' else 'the buy' end,$b$],
    array['public.bl_sync_apply(uuid,jsonb,text,uuid,uuid,jsonb,jsonb)', $a$if k in ('port_of_loading', 'destination', 'fpod', 'vessel_name') and$a$, $b$if k in ('port_of_loading', 'destination', 'fpod', 'vessel_name', 'voyage_no', 'commodity', 'package_type') and$b$],
    array['public.save_invoice', $a$coalesce(nullif(p ->> 'invoice_date', '')::date, current_date), v_cur, v_me, v_me)$a$, $b$coalesce(nullif(p ->> 'invoice_date', '')::date, (now() at time zone 'Asia/Kolkata')::date), v_cur, v_me, v_me)$b$]
  ] loop
    d := pg_get_functiondef(case when e[1] like '%(%' then e[1]::regprocedure::oid else e[1]::regproc::oid end);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3394: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
