-- 1301 (17 Dec): Kinetic rows that name an old container type ("20 ft dry", "40 ft OT", ...) now name the ISO type with the same
-- ISO code ("20GP", "40OT", ...), the way RKS's 1277 did it. Kinetic only. Data file. NOT APPLIED. Runs only on Ameya's yes.
-- Needs 1300 first (it adds Kinetic's ISO types; this file stops if any is missing).
--
-- Rows it changes (read on live 17 Dec; nothing else matched):
--   ff_containers.size_type  "20 ft dry" -> "20GP": 51 rows
--       KLF2627000001: 9   KLF2627000002: 7   KLF2627000003: 13   KLF2627000004: 12   KLF2627000005: 10
--   bookings.container_type:  KLNVO2627000025 "20 ft OT" -> "20OT";  KLNVO2627000027 "20 ft dry" -> "20GP"   (2 rows)
--   bookings.container_details (each box's "containerType"):
--       KLNVO2627000026 (id 46cebc5b-fe03-46ec-a903-912da04bae8e): box 1 "20 ft dry" -> "20GP", box 2 "40 ft OT" -> "40OT"   (1 row)
--   rks_booking_drafts.payload (every "type" value in containers and rate lines), 2 saved Kinetic drafts:
--       ae48fd13-ae16-4a00-b045-3a960ac930f4  "7 WORLD STONA: Antalya to Nhava Sheva"          "20 ft dry" -> "20GP"
--       22d990e1-24a9-4fa6-9a24-a47f2f067137  "Shivalika Global: Khor al Fakkan to Nhava Sheva" "20 ft dry" -> "20GP"
--   ff_agent_rates.container_type, ff_shipments.container_type / size_of_container: covered, 0 rows on 17 Dec.
--
-- Mapping used (old Kinetic name -> Kinetic ISO name, same ISO code): 20 ft dry->20GP, 20 ft FR->20FR, 20 ft HC->20HC, 20 ft OT->20OT,
--   20 ft reefer->20RF, 20 ft tank->20TK, 20 ft ventilated->20VH, 40 ft dry->40GP, 40 ft FR->40FR, 40 ft HC->40HC, 40 ft HC OT->40HC OT,
--   40 ft HC reefer->40RH, 40 ft OT->40OT, 40 ft reefer->40RF, 40 ft tank->40TK, 45 ft HC->45HC.
--
-- Left alone ("needs Ameya"):
--   "40 ft ER" and "40 ft ISO" have no ISO code; no row uses them.
--   bookings.size_of_container "3" (KLNVO2627000025) and "44" (KLNVO2627000026) are not a size; both are test bookings (cleared at go-live by 1308).
--   The fleet (public.containers: "20 FT"/"40 FT", "HD"/"GP"/"REF", ISO 2210/4330/4430) is a different format, read by the BL print,
--   the position report and sizeGroup(); it is not changed. Whether the 13 "40 FT REF" boxes are 40RF or 40RH waits for the fleet sheets.
--   ff_shipments.size_of_container is blank on all 5 KLF bookings and stays blank (RKS 054-058 also keep it blank; the box rows carry the type).
--
-- Every changed row is kept in public._fix_1301 (old value or old JSON) so 1301_undo.sql can put it back.
begin;

create table if not exists public._fix_1301 (tbl text not null, col text not null, row_id uuid not null, old_value text, old_json jsonb,
  primary key (tbl, col, row_id));
alter table public._fix_1301 enable row level security; -- no policies: only the database owner reads it

create temp table m_1301 (old_name text primary key, new_name text not null) on commit drop;

do $$
declare
  v_kl uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  v_n int;
  mr record;
begin
  if not exists (select 1 from public.tenants where id = v_kl and name = 'Kinetic Line') then raise exception 'Kinetic Line tenant not found'; end if;
  if to_regclass('public._fix_1300') is null then raise exception 'Apply 1300 first (Kinetic ISO container types)'; end if;

  insert into m_1301 (old_name, new_name) values
    ('20 ft dry','20GP'), ('20 ft FR','20FR'), ('20 ft HC','20HC'), ('20 ft OT','20OT'), ('20 ft reefer','20RF'), ('20 ft tank','20TK'),
    ('20 ft ventilated','20VH'), ('40 ft dry','40GP'), ('40 ft FR','40FR'), ('40 ft HC','40HC'), ('40 ft HC OT','40HC OT'),
    ('40 ft HC reefer','40RH'), ('40 ft OT','40OT'), ('40 ft reefer','40RF'), ('40 ft tank','40TK'), ('45 ft HC','45HC');

  -- every pair must be Kinetic's old type and Kinetic's ISO type with the same ISO code
  select count(*) into v_n from m_1301 m
    join public.container_types o on o.tenant_id = v_kl and o.name = m.old_name
    join public.container_types n on n.tenant_id = v_kl and n.name = m.new_name and n.active
   where o.iso_code = n.iso_code;
  if v_n <> 16 then raise exception 'Only % of the 16 old->ISO pairs match on ISO code under Kinetic; check 1300 ran', v_n; end if;

  -- record (pass 1)
  insert into public._fix_1301 (tbl, col, row_id, old_value)
  select 'ff_containers', 'size_type', c.id, c.size_type from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
   where s.tenant_id = v_kl and c.size_type in (select old_name from m_1301) on conflict do nothing;
  insert into public._fix_1301 (tbl, col, row_id, old_value)
  select 'ff_agent_rates', 'container_type', r.id, r.container_type from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
   where s.tenant_id = v_kl and r.container_type in (select old_name from m_1301) on conflict do nothing;
  insert into public._fix_1301 (tbl, col, row_id, old_value)
  select 'ff_shipments', 'container_type', s.id, s.container_type from public.ff_shipments s
   where s.tenant_id = v_kl and s.container_type in (select old_name from m_1301) on conflict do nothing;
  insert into public._fix_1301 (tbl, col, row_id, old_value)
  select 'ff_shipments', 'size_of_container', s.id, s.size_of_container from public.ff_shipments s
   where s.tenant_id = v_kl and s.size_of_container in (select old_name from m_1301) on conflict do nothing;
  insert into public._fix_1301 (tbl, col, row_id, old_value)
  select 'bookings', 'container_type', b.id, b.container_type from public.bookings b
   where b.tenant_id = v_kl and b.container_type in (select old_name from m_1301) on conflict do nothing;
  insert into public._fix_1301 (tbl, col, row_id, old_json)
  select 'bookings', 'container_details', b.id, b.container_details from public.bookings b
   where b.tenant_id = v_kl and jsonb_typeof(b.container_details) = 'array'
     and exists (select 1 from jsonb_array_elements(b.container_details) e where e->>'containerType' in (select old_name from m_1301))
  on conflict do nothing;
  insert into public._fix_1301 (tbl, col, row_id, old_json)
  select 'rks_booking_drafts', 'payload', d.id, d.payload from public.rks_booking_drafts d
   where d.tenant_id = v_kl and exists (select 1 from m_1301 m where d.payload::text like '%"' || m.old_name || '"%')
  on conflict do nothing;

  -- change (pass 2)
  update public.ff_containers c set size_type = m.new_name
    from public.ff_shipments s, m_1301 m where s.id = c.ff_shipment_id and s.tenant_id = v_kl and c.size_type = m.old_name;
  update public.ff_agent_rates r set container_type = m.new_name
    from public.ff_shipments s, m_1301 m where s.id = r.ff_shipment_id and s.tenant_id = v_kl and r.container_type = m.old_name;
  update public.ff_shipments s set container_type = m.new_name from m_1301 m where s.tenant_id = v_kl and s.container_type = m.old_name;
  update public.ff_shipments s set size_of_container = m.new_name from m_1301 m where s.tenant_id = v_kl and s.size_of_container = m.old_name;
  update public.bookings b set container_type = m.new_name from m_1301 m where b.tenant_id = v_kl and b.container_type = m.old_name;
  update public.bookings b set container_details = (
      select jsonb_agg(case when m.new_name is not null then jsonb_set(e, '{containerType}', to_jsonb(m.new_name)) else e end order by o)
        from jsonb_array_elements(b.container_details) with ordinality x(e, o)
        left join m_1301 m on m.old_name = e->>'containerType')
   where b.tenant_id = v_kl and b.id in (select row_id from public._fix_1301 where tbl = 'bookings' and col = 'container_details');
  for mr in select old_name, new_name from m_1301 loop
    update public.rks_booking_drafts d set payload = replace(d.payload::text, '"' || mr.old_name || '"', '"' || mr.new_name || '"')::jsonb
     where d.tenant_id = v_kl and d.payload::text like '%"' || mr.old_name || '"%';
  end loop;
end $$;

commit;
