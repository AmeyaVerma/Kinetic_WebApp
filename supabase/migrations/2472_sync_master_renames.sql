-- 2472 (Siddharth, 21 Dec 2026, his words): "if there are same things on two different parts of the ERP, they should be in sync for sure."
--
-- Names copied from a master onto bookings stayed as they were when the master was renamed:
--   * RKS and Kinetic freight jobs (ff_shipments): customer_name was filled from the party only when blank (ff_customer_follows_party),
--     and shipper, consignee, notify, line, agent and port of loading are text next to their master link.
--   * Kinetic NVOCC bookings (bookings): customer name, shipper, consignee, notify, POL, POD and shipping line are text only.
--   * Draft invoices keep the party's name and GSTIN as text.
--   * Kinetic agents had no party (agent_party_link ran for RKS only), so a Kinetic agent was not a party for invoices and SOA.
-- After: renaming a party, port, line or agent in its master renames it on every open booking, freight job and draft invoice that shows it.
--   Party: booking party and customer names that equal the old name; shipper, consignee and notify text whose first line starts with the
--   old name (the address lines under it stay). Issued invoices, closed or cancelled jobs and cancelled bookings keep what was printed.
--   A row that a lock refuses is skipped; the master rename itself never fails because of a booking.
--   New Kinetic agents get their party as RKS ones do (an existing party of the same name is linked, not duplicated).
-- Existing Kinetic agents are linked by 2479_sync_backfill.sql, run separately. Undo: 2472_undo.sql.
begin;

-- Replace the old name at the start of a name-and-address block, keeping the rest.
create or replace function public.sync_lead_name(p_text text, p_old text, p_new text)
returns text language sql immutable as $$
  select case
    when p_text is null or nullif(btrim(coalesce(p_old, '')), '') is null or p_new is null then p_text
    when upper(btrim(p_text)) = upper(btrim(p_old)) then p_new
    when upper(p_text) like upper(btrim(p_old)) || E'\n%' or upper(p_text) like upper(btrim(p_old)) || E'\r\n%'
      then p_new || substr(p_text, length(btrim(p_old)) + 1)
    else p_text end $$;

-- Parties
create or replace function public.sync_party_rename()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare p_key_change text := coalesce(current_setting('app.key_change', true), ''); p_lifecycle_apply text := coalesce(current_setting('app.lifecycle_apply', true), ''); r record; o_names text[]; v_new text;
begin
  if (new.legal_name, new.display_name) is not distinct from (old.legal_name, old.display_name) then return null; end if;
  o_names := array_remove(array[old.legal_name, old.display_name], null);
  v_new := new.legal_name;

  -- Kinetic NVOCC bookings
  for r in select id, booking_party_id, booking_party_name, shipper, consignee, notify_party from public.bookings
            where tenant_id = new.tenant_id and not coalesce(cancelled, false) and not coalesce(voided, false)
              and (booking_party_id = new.id::text
                   or upper(split_part(coalesce(shipper, ''), E'\n', 1)) = any (select upper(btrim(x)) from unnest(o_names) x)
                   or upper(split_part(coalesce(consignee, ''), E'\n', 1)) = any (select upper(btrim(x)) from unnest(o_names) x)
                   or upper(split_part(coalesce(notify_party, ''), E'\n', 1)) = any (select upper(btrim(x)) from unnest(o_names) x)) loop
    begin
      update public.bookings set
        booking_party_name = case when r.booking_party_id = new.id::text and r.booking_party_name = old.display_name then new.display_name
                                  when r.booking_party_id = new.id::text and r.booking_party_name = old.legal_name then new.legal_name
                                  else booking_party_name end,
        shipper = public.sync_lead_name(public.sync_lead_name(shipper, old.legal_name, v_new), old.display_name, new.display_name),
        consignee = public.sync_lead_name(public.sync_lead_name(consignee, old.legal_name, v_new), old.display_name, new.display_name),
        notify_party = public.sync_lead_name(public.sync_lead_name(notify_party, old.legal_name, v_new), old.display_name, new.display_name)
       where id = r.id;
    exception when others then null;
    end;
  end loop;

  -- Freight jobs (RKS and Kinetic): by their party links
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  for r in select id from public.ff_shipments
            where tenant_id = new.tenant_id and deleted_at is null and not coalesce(lc_closed, false)
              and coalesce(workflow_status, '') not in ('Cancelled', 'Closed')
              and new.id in (booking_party_id, shipper_party_id, consignee_party_id, notify_party_id) loop
    begin
      update public.ff_shipments s set
        customer_name = case when s.booking_party_id = new.id and s.customer_name = old.display_name then new.display_name
                             when s.booking_party_id = new.id and s.customer_name = old.legal_name then new.legal_name
                             else s.customer_name end,
        shipper = case when s.shipper_party_id = new.id then public.sync_lead_name(s.shipper, old.legal_name, v_new) else s.shipper end,
        consignee = case when s.consignee_party_id = new.id then public.sync_lead_name(s.consignee, old.legal_name, v_new) else s.consignee end,
        notify_party = case when s.notify_party_id = new.id then public.sync_lead_name(s.notify_party, old.legal_name, v_new) else s.notify_party end
       where s.id = r.id;
    exception when others then null;
    end;
  end loop;
  perform set_config('app.key_change', p_key_change, true);
  perform set_config('app.lifecycle_apply', p_lifecycle_apply, true);

  -- Draft invoices
  for r in select id from public.invoices
            where party_id = new.id and deleted_at is null and coalesce(status, '') ilike 'draft' loop
    begin
      update public.invoices set
        party_name = case when party_name = old.display_name then new.display_name
                          when party_name = old.legal_name then new.legal_name else party_name end,
        party_gstin = case when party_gstin is not distinct from old.gstin then new.gstin else party_gstin end
       where id = r.id;
    exception when others then null;
    end;
  end loop;
  return null;
end $$;

drop trigger if exists zz_sync_party_rename on public.parties;
create trigger zz_sync_party_rename after update of legal_name, display_name on public.parties
  for each row execute function public.sync_party_rename();

-- A GSTIN corrected on the party reaches draft invoices too.
create or replace function public.sync_party_gstin()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  if new.gstin is not distinct from old.gstin then return null; end if;
  for r in select id from public.invoices
            where party_id = new.id and deleted_at is null and coalesce(status, '') ilike 'draft'
              and party_gstin is not distinct from old.gstin loop
    begin
      update public.invoices set party_gstin = new.gstin where id = r.id;
    exception when others then null;
    end;
  end loop;
  return null;
end $$;

drop trigger if exists zz_sync_party_gstin on public.parties;
create trigger zz_sync_party_gstin after update of gstin on public.parties
  for each row execute function public.sync_party_gstin();

-- Ports
create or replace function public.sync_port_rename()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare p_key_change text := coalesce(current_setting('app.key_change', true), ''); p_lifecycle_apply text := coalesce(current_setting('app.lifecycle_apply', true), ''); r record;
begin
  if new.name is not distinct from old.name then return null; end if;
  for r in select id from public.bookings
            where tenant_id = new.tenant_id and not coalesce(cancelled, false) and not coalesce(voided, false)
              and (upper(btrim(pol)) = upper(btrim(old.name)) or upper(btrim(pod)) = upper(btrim(old.name))) loop
    begin
      update public.bookings set
        pol = case when upper(btrim(pol)) = upper(btrim(old.name)) then new.name else pol end,
        pod = case when upper(btrim(pod)) = upper(btrim(old.name)) then new.name else pod end
       where id = r.id;
    exception when others then null;
    end;
  end loop;
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  for r in select id from public.ff_shipments
            where tenant_id = new.tenant_id and deleted_at is null and not coalesce(lc_closed, false)
              and coalesce(workflow_status, '') not in ('Cancelled', 'Closed')
              and port_of_loading_id = new.id and position(upper(old.name) in upper(coalesce(port_of_loading, ''))) > 0 loop
    begin
      update public.ff_shipments set port_of_loading = replace(port_of_loading, old.name, new.name),
             edit_reason = 'Port renamed in the master: ' || old.name || ' to ' || new.name
       where id = r.id;
    exception when others then null;
    end;
  end loop;
  perform set_config('app.key_change', p_key_change, true);
  perform set_config('app.lifecycle_apply', p_lifecycle_apply, true);
  return null;
end $$;

drop trigger if exists zz_sync_port_rename on public.sea_ports;
create trigger zz_sync_port_rename after update of name on public.sea_ports
  for each row execute function public.sync_port_rename();

-- Lines
create or replace function public.sync_line_rename()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare p_key_change text := coalesce(current_setting('app.key_change', true), ''); p_lifecycle_apply text := coalesce(current_setting('app.lifecycle_apply', true), ''); r record;
begin
  if new.name is not distinct from old.name then return null; end if;
  for r in select id from public.bookings
            where tenant_id = new.tenant_id and not coalesce(cancelled, false) and not coalesce(voided, false)
              and upper(btrim(shipping_line)) = upper(btrim(old.name)) loop
    begin
      update public.bookings set shipping_line = new.name where id = r.id;
    exception when others then null;
    end;
  end loop;
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  for r in select id from public.ff_shipments
            where tenant_id = new.tenant_id and deleted_at is null and not coalesce(lc_closed, false)
              and coalesce(workflow_status, '') not in ('Cancelled', 'Closed')
              and line_id = new.id and line_name is distinct from new.name loop
    begin
      update public.ff_shipments set line_name = new.name,
             edit_reason = 'Line renamed in the master: ' || old.name || ' to ' || new.name
       where id = r.id;
    exception when others then null;
    end;
  end loop;
  perform set_config('app.key_change', p_key_change, true);
  perform set_config('app.lifecycle_apply', p_lifecycle_apply, true);
  return null;
end $$;

drop trigger if exists zz_sync_line_rename on public.lines;
create trigger zz_sync_line_rename after update of name on public.lines
  for each row execute function public.sync_line_rename();

-- Agents: freight jobs show the agent's new name.
create or replace function public.sync_agent_rename()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare p_key_change text := coalesce(current_setting('app.key_change', true), ''); p_lifecycle_apply text := coalesce(current_setting('app.lifecycle_apply', true), ''); r record;
begin
  if new.name is not distinct from old.name then return null; end if;
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  for r in select id from public.ff_shipments
            where agent_ref = new.id and deleted_at is null and not coalesce(lc_closed, false)
              and coalesce(workflow_status, '') not in ('Cancelled', 'Closed') and agent_name is distinct from new.name loop
    begin
      update public.ff_shipments set agent_name = new.name where id = r.id;
    exception when others then null;
    end;
  end loop;
  perform set_config('app.key_change', p_key_change, true);
  perform set_config('app.lifecycle_apply', p_lifecycle_apply, true);
  return null;
end $$;

drop trigger if exists zz_sync_agent_rename on public.agents;
create trigger zz_sync_agent_rename after update of name on public.agents
  for each row execute function public.sync_agent_rename();

-- New agents get a party on Kinetic too (was RKS only). A party of the same name in the company is linked instead of a second one.
create or replace function public.agent_party_link()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if new.party_id is not null or new.tenant_id not in ('1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, '346b813c-572d-487a-ba55-e800f04753fd'::uuid) then
    return new;
  end if;
  select id into v_id from public.parties
   where tenant_id = new.tenant_id and merged_into is null
     and upper(btrim(new.name)) in (upper(btrim(legal_name)), upper(btrim(display_name)))
   order by created_at limit 1;
  if v_id is null then
    insert into public.parties (tenant_id, legal_name, display_name, roles, status)
    values (new.tenant_id, new.name, new.name, array['Agent'], 'Active') returning id into v_id;
  end if;
  new.party_id := v_id;
  return new;
end $$;

commit;
