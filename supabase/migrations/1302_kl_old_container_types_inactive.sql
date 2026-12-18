-- 1302 (17 Dec): Kinetic's 16 old container type names are marked inactive, so pickers offer only the ISO list (audit K-F14, K-F53).
-- Kinetic only. Data file (master rows). NOT APPLIED. Runs only on Ameya's yes. Needs 1300 and 1301 first.
--
-- Rows it changes: public.container_types under Kinetic Line, active true -> false (rows stay, history keeps showing the name):
--   20 ft dry (09129f9c-1488-46e0-85b3-b608ec6fd68c), 20 ft FR, 20 ft HC, 20 ft OT, 20 ft reefer, 20 ft tank, 20 ft ventilated,
--   40 ft dry, 40 ft FR, 40 ft HC, 40 ft HC OT, 40 ft HC reefer, 40 ft OT, 40 ft reefer, 40 ft tank, 45 ft HC   (16 rows)
-- Left active ("needs Ameya": no ISO code, no row uses them): "40 ft ER", "40 ft ISO".
--
-- After this, check 3 of 1277_proof.sql ("Kinetic's own 20 ft dry is untouched") reads false on purpose.
-- Stops if any Kinetic row still names one of these types (run 1301 first).
-- Undo: 1302_undo.sql sets exactly these rows active again (ids in public._fix_1302).
begin;

create table if not exists public._fix_1302 (row_id uuid primary key, name text not null, old_active boolean not null);
alter table public._fix_1302 enable row level security; -- no policies: only the database owner reads it

do $$
declare
  v_kl uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  v_old text[] := array['20 ft dry','20 ft FR','20 ft HC','20 ft OT','20 ft reefer','20 ft tank','20 ft ventilated','40 ft dry','40 ft FR',
                        '40 ft HC','40 ft HC OT','40 ft HC reefer','40 ft OT','40 ft reefer','40 ft tank','45 ft HC'];
  v_n int;
begin
  if not exists (select 1 from public.tenants where id = v_kl and name = 'Kinetic Line') then raise exception 'Kinetic Line tenant not found'; end if;
  if to_regclass('public._fix_1301') is null then raise exception 'Apply 1301 first (moves Kinetic rows to the ISO names)'; end if;
  select (select count(*) from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id where s.tenant_id = v_kl and c.size_type = any (v_old))
       + (select count(*) from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id where s.tenant_id = v_kl and r.container_type = any (v_old))
       + (select count(*) from public.ff_shipments where tenant_id = v_kl and (container_type = any (v_old) or size_of_container = any (v_old)))
       + (select count(*) from public.bookings where tenant_id = v_kl and container_type = any (v_old))
    into v_n;
  if v_n > 0 then raise exception '% Kinetic row(s) still name an old container type; run 1301 again first', v_n; end if;
  select count(*) into v_n from public.container_types where tenant_id = v_kl and name = any (v_old);
  if v_n <> 16 then raise exception 'Kinetic has % of the 16 old container type names (expected 16)', v_n; end if;

  perform set_config('app.master_change_apply', '1', true);
  insert into public._fix_1302 (row_id, name, old_active)
  select id, name, active from public.container_types where tenant_id = v_kl and name = any (v_old) and active on conflict do nothing;
  update public.container_types t set active = false from public._fix_1302 f where f.row_id = t.id and t.tenant_id = v_kl;
end $$;

commit;
