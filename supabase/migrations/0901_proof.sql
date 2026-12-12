-- Rolled-back proof for 0901: a second ongoing booking cannot take an HBL or MBL no. that another ongoing booking has; a closed
-- booking's number can be reused; an unrelated edit of a booking that already shares a number is not blocked. Ends in ROLLBACK.
begin;
\i 0901_bl_no_duplicate_guard.sql

do $$
declare a uuid; b uuid; c uuid; refused boolean;
begin
  -- three ongoing RKS bookings that are not part of a consolidation
  select id into a from public.ff_shipments f where public.is_rks_tenant(f.tenant_id) and f.deleted_at is null and not coalesce(f.is_test, false)
     and not coalesce(f.lc_closed, false) and coalesce(f.workflow_status, '') not in ('Closed', 'Cancelled') and f.parent_id is null
     and not exists (select 1 from public.ff_shipments k where k.parent_id = f.id) order by f.created_at desc limit 1;
  select id into b from public.ff_shipments f where public.is_rks_tenant(f.tenant_id) and f.id <> a and f.deleted_at is null and not coalesce(f.is_test, false)
     and not coalesce(f.lc_closed, false) and coalesce(f.workflow_status, '') not in ('Closed', 'Cancelled') and f.parent_id is null
     and f.tenant_id = (select tenant_id from public.ff_shipments where id = a)
     and not exists (select 1 from public.ff_shipments k where k.parent_id = f.id) order by f.created_at desc limit 1;
  if a is null or b is null then raise exception 'PROOF SKIPPED: fewer than two ongoing RKS bookings'; end if;

  -- 1. HBL: A takes a new number, B is refused the same number (spaces and case ignored)
  update public.ff_shipments set hbl_no = 'PROOF0901HBL' where id = a;
  refused := false;
  begin update public.ff_shipments set hbl_no = 'proof 0901 hbl' where id = b; exception when unique_violation then refused := true; end;
  if not refused then raise exception 'FAIL: duplicate HBL was allowed'; end if;

  -- 2. MBL: same
  update public.ff_shipments set mbl_no = 'PROOF0901MBL' where id = a;
  refused := false;
  begin update public.ff_shipments set mbl_no = 'PROOF0901MBL' where id = b; exception when unique_violation then refused := true; end;
  if not refused then raise exception 'FAIL: duplicate MBL was allowed'; end if;

  -- 3. once A is cancelled its numbers can be used again
  update public.ff_shipments set workflow_status = 'Cancelled' where id = a;
  update public.ff_shipments set hbl_no = 'PROOF0901HBL', mbl_no = 'PROOF0901MBL' where id = b;

  -- 4. an edit that does not touch the numbers is never blocked, even when two rows already share them
  update public.ff_shipments set workflow_status = null where id = a;
  update public.ff_shipments set remark = coalesce(remark, '') where id = a;

  -- 5. a child of a consolidation may share its parent's MBL
  select id into c from public.ff_shipments f where f.tenant_id = (select tenant_id from public.ff_shipments where id = b) and f.id not in (a, b)
     and f.deleted_at is null and not coalesce(f.is_test, false) and not coalesce(f.lc_closed, false) and f.parent_id is null
     and not exists (select 1 from public.ff_shipments k where k.parent_id = f.id) order by f.created_at desc limit 1;
  if c is not null then
    update public.ff_shipments set parent_id = b where id = c;
    update public.ff_shipments set mbl_no = 'PROOF0901MBL' where id = c;
  end if;

  raise notice 'PROOF 0901 passed: duplicate HBL and MBL refused, reuse after cancel allowed, unrelated edit allowed, consolidation child shares MBL (%)', coalesce(c::text, 'no third booking, step 5 skipped');
end $$;
rollback;
