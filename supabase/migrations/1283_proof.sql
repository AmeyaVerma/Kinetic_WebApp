-- 1283 proof (read-only). Run before and after 1283_rks_merge_duplicate_parties.sql.
-- Before values below were read on live on 17 Dec 2026.
with rks as (select id from public.tenants where name = 'RKS Global Logistics'),
     m(keep_code, drop_code) as (values
       ('PTY-00062','PTY-00241'),('PTY-00062','PTY-00273'),('PTY-00272','PTY-00236'),('PTY-00099','PTY-00100'),
       ('PTY-00110','PTY-00258'),('PTY-00038','PTY-00034'),('PTY-00228','PTY-00111'),('PTY-00153','PTY-00151'),('PTY-00153','PTY-00150')),
     p as (select m.keep_code, m.drop_code, k.id kid, d.id did, d.merged_into, d.status
             from m join public.parties k on k.code = m.keep_code and k.tenant_id = (select id from rks)
                    join public.parties d on d.code = m.drop_code and d.tenant_id = (select id from rks))
select 1 as check_no, 'folded record points at kept record and is Inactive' as what,
       count(*) filter (where merged_into = kid and status = 'Inactive') as got, 'before 0, after 9' as expect from p
union all
select 2, 'bookings (ff_shipments) still on a folded record, any party column',
       (select count(*) from public.ff_shipments s join p on p.did in (s.booking_party_id, s.consignee_party_id, s.notify_party_id, s.shipper_party_id) or s.customer_id = p.did::text),
       'before 6, after 0'
union all
select 3, 'Royale Impex PTY-00062 bookings as booking party',
       (select count(*) from public.ff_shipments s join p on p.kid = s.booking_party_id where p.keep_code = 'PTY-00062' and p.drop_code = 'PTY-00241'),
       'before 0, after 5 (025/027/044/048/049)'
union all
select 4, 'bookings where customer_id differs from booking party (whole database)',
       (select count(*) from public.ff_shipments where booking_party_id is not null and customer_id is distinct from booking_party_id::text),
       'before 0, after 0'
union all
select 5, 'unmerged RKS parties',
       (select count(*) from public.parties where tenant_id = (select id from rks) and merged_into is null),
       'before 272, after 263'
union all
select 6, 'invoices on folded records',
       (select count(*) from public.invoices i join p on i.party_id = p.did), 'before 0, after 0'
union all
select 7, 'values recorded for undo (_fix_1283 ref rows / party rows)',
       case when to_regclass('public._fix_1283') is null then null
            else (select count(*) from public._fix_1283 where kind = 'ref') end,
       'before: null (no table), after: about 20 ref rows (party ids on 5 Royale Impex bookings + their customer name)';

-- per pair: references to the folded record anywhere (after: every drop_refs = 0)
with rks as (select id from public.tenants where name = 'RKS Global Logistics')
select d.code as drop_code, k.code as keep_code,
  (select count(*) from public.ff_shipments s where d.id in (s.booking_party_id, s.consignee_party_id, s.notify_party_id, s.shipper_party_id) or s.customer_id = d.id::text)
  + (select count(*) from public.invoices i where i.party_id = d.id)
  + (select count(*) from public.bookings b where d.id::text in (b.booking_party_id, b.origin_agent_id, b.destination_agent_id)) as drop_refs,
  (select count(*) from public.ff_shipments s where k.id in (s.booking_party_id, s.consignee_party_id, s.notify_party_id, s.shipper_party_id)) as keep_bookings,
  k.aliases as keep_aliases
from public.parties d join public.parties k on k.tenant_id = d.tenant_id
where d.tenant_id = (select id from rks)
  and (d.code, k.code) in (('PTY-00241','PTY-00062'),('PTY-00273','PTY-00062'),('PTY-00236','PTY-00272'),('PTY-00100','PTY-00099'),
       ('PTY-00258','PTY-00110'),('PTY-00034','PTY-00038'),('PTY-00111','PTY-00228'),('PTY-00151','PTY-00153'),('PTY-00150','PTY-00153'))
order by k.code, d.code;
