-- A second run stops here and changes nothing; 3644_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3644 and signature = '(done)') then raise exception '3644 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3644 The bookings and papers behind a Finance figure, for NVOCC (B3): the short booking list, the invoices of a booking. By the switch finance_nvocc; others as they were.
create or replace function pg_temp.swap(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int; i int; -- pairs: the text as it stands (exactly once), the text in its place
begin
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  for i in 1 .. array_length(p, 1) / 2 loop
    n := (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[2 * i - 1], 80); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  execute d;
end $s$;

select pg_temp.swap(3644, 'public.fin_booking_lite(uuid[])', $a$   where s.tenant_id = v_ten and s.id = any(coalesce(p_ids, '{}'::uuid[]))
   order by s.created_at desc;$a$, $b$   where s.tenant_id = v_ten and s.id = any(coalesce(p_ids, '{}'::uuid[]))
  union all
  select b.id, b.booking_ref::text, b.booking_party_name::text, b.direction::text, 'NVOCC', b.pol::text, b.pol::text, b.pod::text, a.name::text, b.workflow_status::text,
         (b.etd at time zone 'Asia/Kolkata')::date::text, (b.etd at time zone 'Asia/Kolkata')::date::text, b.created_at::text
    from public.bookings b left join public.agents a on a.tenant_id = b.tenant_id and a.id::text = case when b.direction = 'Import' then b.origin_agent_id else coalesce(b.pod_agent_id::text, b.destination_agent_id) end
   where b.tenant_id = v_ten and public._fin_nv(v_ten) and b.module = 'nvocc' and b.id = any(coalesce(p_ids, '{}'::uuid[]))
   order by 13 desc;$b$);
select pg_temp.swap(3644, 'public.fin_ar_docs(text,date,date,uuid)', $a$i.paid_at::text, i.ff_shipment_id
$a$, $b$i.paid_at::text, case when public._fin_nv(v_ten) then coalesce(i.ff_shipment_id, i.booking_id) else i.ff_shipment_id end
$b$, $a$else i.ff_shipment_id = p_booking$a$, $b$else i.ff_shipment_id = p_booking or public._fin_nv(v_ten) and i.booking_id = p_booking$b$,
  $a$i.doc_kind = 'Proforma' and i.cancelled_at is null$a$, $b$i.doc_kind = 'Proforma' and (i.made_in_erp or not public._fin_nv(v_ten)) and i.cancelled_at is null$b$); -- proformas of the old ERP were never sales; their invoices are
select pg_temp.swap(3644, 'public.fin_staff_receipts(date,date)', $a$s.ref::text, i.ff_shipment_id$a$, $b$coalesce(s.ref, case when public._fin_nv(v_t) then (select b.booking_ref from public.bookings b where b.id = i.booking_id) end)::text, i.ff_shipment_id$b$);

insert into public._functions_before (migration, signature, body) values (3644, '(done)', 'select 1');
notify pgrst, 'reload schema';
