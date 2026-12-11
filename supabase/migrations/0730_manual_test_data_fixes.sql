-- 0730 (Siddharth's manual test, 12 Dec): data fixes. NOT APPLIED until Ameya says yes. Dry-run lists are in the DEV 24 report.
--  6. Port master (RKS): "Jawaharlal Nehru (Nhava Sheva)" becomes "Nhava Sheva"; code stays INNSA. The RKS bookings that carry the old name as text follow it.
--     The Kinetic row of the master is left as it is (Kinetic unchanged).
--  8. HS codes without the dot, stored: the master already stores the 6 digits in "code"; the 5 RKS bookings that carry "2515.12" lose the dot, and a trigger keeps
--     new values dot-free on ff_shipments.hs_code and booking_hs_lines.hs_code.
update public.sea_ports set name = 'Nhava Sheva' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and code = 'INNSA' and name = 'Jawaharlal Nehru (Nhava Sheva)';
update public.ff_shipments set port_of_loading = 'Nhava Sheva' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and port_of_loading = 'Jawaharlal Nehru (Nhava Sheva)';
update public.ff_shipments set origin = 'Nhava Sheva' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and origin = 'Jawaharlal Nehru (Nhava Sheva)';
update public.ff_shipments set destination = 'Nhava Sheva' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and destination = 'Jawaharlal Nehru (Nhava Sheva)';

create or replace function public.tg_hs_code_no_dot() returns trigger language plpgsql as $$
begin
  if new.hs_code is not null and new.hs_code like '%.%' then new.hs_code := replace(new.hs_code, '.', ''); end if;
  return new;
end $$;
drop trigger if exists hs_code_no_dot on public.ff_shipments;
create trigger hs_code_no_dot before insert or update of hs_code on public.ff_shipments for each row execute function public.tg_hs_code_no_dot();
drop trigger if exists hs_code_no_dot on public.booking_hs_lines;
create trigger hs_code_no_dot before insert or update of hs_code on public.booking_hs_lines for each row execute function public.tg_hs_code_no_dot();
update public.ff_shipments set hs_code = replace(hs_code, '.', '') where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and hs_code like '%.%';
update public.booking_hs_lines set hs_code = replace(hs_code, '.', '') where hs_code like '%.%';
