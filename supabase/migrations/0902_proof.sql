-- Rolled-back proof for 0902: four containers of one type go onto a booking with no numbers; a blank number is stored as NULL; a fifth
-- is refused when the booking has 4; a number typed later is still checked (format and duplicates); deleting a blank container leaves
-- the booking-level activity marks alone. Ends in ROLLBACK.
begin;
\i 0902_container_no_blank_until_known.sql

do $$
declare b uuid; t uuid; n int; refused boolean; first_id uuid; nullable text;
begin
  select is_nullable into nullable from information_schema.columns where table_schema = 'public' and table_name = 'ff_containers' and column_name = 'container_no';
  if nullable <> 'YES' then raise exception 'FAIL: container_no is still NOT NULL'; end if;

  -- an ongoing RKS booking with no containers yet
  select f.id, f.tenant_id into b, t from public.ff_shipments f where public.is_rks_tenant(f.tenant_id) and f.deleted_at is null and not coalesce(f.lc_closed, false)
     and coalesce(f.workflow_status, '') not in ('Closed', 'Cancelled') and not exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id)
   order by f.created_at desc limit 1;
  if b is null then raise exception 'PROOF SKIPPED: no ongoing RKS booking without containers'; end if;
  update public.ff_shipments set number_of_containers = '4' where id = b;

  -- 1. Quick add 4 × 20GP with blank numbers (what the screen sends), one of them as '  '
  insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type)
  values (t, b, null, '20GP'), (t, b, null, '20GP'), (t, b, null, '20GP'), (t, b, '  ', '20GP');
  select count(*) into n from public.ff_containers where ff_shipment_id = b and container_no is null;
  if n <> 4 then raise exception 'FAIL: expected 4 containers without a number, got %', n; end if;

  -- 2. a fifth is refused: the booking has 4
  refused := false;
  begin insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type) values (t, b, null, '20GP');
  exception when others then refused := true; end;
  if not refused then raise exception 'FAIL: a 5th container was allowed on a booking of 4'; end if;

  -- 3. a number typed later is still checked: a bad check digit is refused, a good one saves, the same one twice on the booking is refused
  select id into first_id from public.ff_containers where ff_shipment_id = b order by created_at, id limit 1;
  refused := false;
  begin update public.ff_containers set container_no = 'PRFU0902004' where id = first_id; exception when others then refused := true; end;
  if not refused then raise exception 'FAIL: a container number with a wrong check digit was allowed'; end if;
  update public.ff_containers set container_no = 'PRFU0902003' where id = first_id;
  refused := false;
  begin update public.ff_containers set container_no = 'PRFU0902003' where id = (select id from public.ff_containers where ff_shipment_id = b and container_no is null limit 1);
  exception when others then refused := true; end;
  if not refused then raise exception 'FAIL: the same number twice on one booking was allowed'; end if;

  -- 4. deleting a blank container leaves the booking-level ('' = whole booking) activity marks alone
  insert into public.ff_container_activity_marks (tenant_id, ff_shipment_id, container_no, step_key, done_on) values (t, b, '', 'proof_0902', current_date);
  delete from public.ff_containers where id = (select id from public.ff_containers where ff_shipment_id = b and container_no is null limit 1);
  if not exists (select 1 from public.ff_container_activity_marks where ff_shipment_id = b and container_no = '' and step_key = 'proof_0902') then
    raise exception 'FAIL: removing a container without a number removed the booking-level mark';
  end if;

  -- 5. lowering the number below the rows already added is still refused (3 rows left)
  refused := false;
  begin update public.ff_shipments set number_of_containers = '2' where id = b; exception when others then refused := true; end;
  if not refused then raise exception 'FAIL: number of containers went below the containers added'; end if;

  raise notice 'PROOF 0902 OK: blank numbers saved as NULL, cap of 4 kept, numbers typed later still checked, booking-level marks kept';
end $$;

-- nothing left blank as '' anywhere
select count(*) as blank_text_numbers_left from public.ff_containers where container_no is not null and btrim(container_no) = '';
select count(*) as stand_in_numbers_left from public.ff_containers where container_no ~ '^TBAZ9[0-9]{6}$';  -- expect 0

rollback;
