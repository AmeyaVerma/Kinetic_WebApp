-- A second run stops here and changes nothing; 3913_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3913 and signature = '(done)') then raise exception '3913 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3913 (full test, 28 Dec 2026), four things that stopped work:
-- 1. The boxes of a cancelled job order no longer block the corrected one, and cannot be taken Port in or CFS IN. The refusal names the other job order. A cancelled job order comes back only while its boxes are free.
-- 2. An Admin may decide their own credit or debit note, as with a purchase bill: with one Admin nobody else can.
-- 3. A deleted draft proforma no longer stops "Close job".
insert into public._functions_before (migration, signature, body)
select 3913, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_container_before()', 'public.cfs_note_before()', 'public.cfs_jo_a_close_guard()', 'public.cfs_jo_cancel_guard()']) s;

do $x$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_container_before()', $a$begin
  new.container_no :=$a$, $b$declare v_other text; v_off boolean;
begin
  new.container_no :=$b$],
    array['public.cfs_container_before()', $a$  if exists (select 1 from public.cfs_containers c where c.tenant_id = new.tenant_id and c.container_no = new.container_no and c.id <> new.id and c.job_order_id <> new.job_order_id and c.cfs_out_date is null) then
    raise exception 'Container % is already open in another job order.', new.container_no using errcode = 'unique_violation';
  end if;$a$, $b$  select j.cancelled_at is not null into v_off from public.cfs_job_orders j where j.id = new.job_order_id;
  if v_off and (new.port_in_date is not null or new.cfs_in_date is not null) and (tg_op = 'INSERT' or new.port_in_date is distinct from old.port_in_date or new.cfs_in_date is distinct from old.cfs_in_date) then
    raise exception 'This job order is cancelled. Container % cannot be taken in on it.', new.container_no using errcode = 'check_violation';
  end if;
  if not coalesce(v_off, false) then
    select j.jo_no into v_other from public.cfs_containers c join public.cfs_job_orders j on j.id = c.job_order_id
     where c.tenant_id = new.tenant_id and c.container_no = new.container_no and c.id <> new.id and c.job_order_id <> new.job_order_id and c.cfs_out_date is null and j.cancelled_at is null limit 1;
    if found then raise exception 'Container % is already open in job order %.', new.container_no, v_other using errcode = 'unique_violation'; end if;
  end if;$b$],
    array['public.cfs_note_before()', $a$if old.created_by = auth.uid() then$a$, $b$if old.created_by = auth.uid() and not public.is_admin() then$b$],
    array['public.cfs_jo_a_close_guard()', $a$i.job_order_id = old.id and i.status = 'draft')$a$, $b$i.job_order_id = old.id and i.status = 'draft' and i.deleted_at is null)$b$],
    array['public.cfs_jo_cancel_guard()', $a$  return new;
end$a$, $b$  if new.cancelled_at is null and old.cancelled_at is not null and exists (select 1 from public.cfs_containers m join public.cfs_containers c on c.tenant_id = m.tenant_id and c.container_no = m.container_no and c.job_order_id <> m.job_order_id
      join public.cfs_job_orders j on j.id = c.job_order_id where m.job_order_id = new.id and m.cfs_out_date is null and c.cfs_out_date is null and j.cancelled_at is null) then
    raise exception 'A container of this job order is now open in another job order, so this one stays cancelled.' using errcode = 'check_violation';
  end if;
  return new;
end$b$]] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3913: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (3913, '(done)', 'select 1');
