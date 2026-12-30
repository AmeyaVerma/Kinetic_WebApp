-- 4067: no DO of a Kinetic NVOCC import without the consignee's factory bond of the year. Real people, allowed and refused, on a LOCAL copy. Rolls back.
begin;
\i tests/payments/people.sql
insert into storage.buckets (id, name) values ('party-documents', 'party-documents') on conflict do nothing;
create temp table t_ (k text primary key, id uuid); grant select on t_ to public;
create function pg_temp.t(p text) returns uuid language sql as $$ select id from t_ where k = p $$;
create function pg_temp.f(p text) returns text language plpgsql security definer as $$ declare n text := pg_temp.t('party')::text || '/' || p; begin insert into storage.objects (bucket_id, name) values ('party-documents', n) on conflict do nothing; return n; end $$;
create function pg_temp.y() returns int language sql as $$ select extract(year from public.kl_local_date(now()))::int $$;
set local session_replication_role = replica;
insert into t_ select 'b', b.id from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false)
  and not coalesce(b.cross_trade, false) and public._freight_terms(b.freight_terms) is not null and not exists (select 1 from public.kl_delivery_orders d where d.booking_id = b.id) order by b.created_at desc limit 1;
insert into t_ values ('party', gen_random_uuid()), ('dup', gen_random_uuid());
insert into public.parties (id, tenant_id, code, legal_name, display_name, party_type) values (pg_temp.t('party'), pg_temp.co('kinetic'), 'TEST-BOND', 'TEST-Bond Granites Pvt. Ltd.', 'TEST-Bond Granites', 'Local');
insert into public.parties (id, tenant_id, code, legal_name, display_name, party_type, merged_into) values (pg_temp.t('dup'), pg_temp.co('kinetic'), 'TEST-BOND2', 'TEST-Bond Stones', 'TEST-Bond Stones', 'Local', pg_temp.t('party'));
update public.bookings set consignee = 'TEST-BOND GRANITES PRIVATE LIMITED' || E'\nPlot 1, TEST', consignee_to_order = false, notify_party = 'SAME AS CONSIGNEE' where id = pg_temp.t('b');
delete from public.kl_do_checks where booking_id = pg_temp.t('b');
insert into public.kl_do_checks (booking_id, tenant_id, hbl_surrendered_at, line_do_received_at) values (pg_temp.t('b'), pg_temp.co('kinetic'), now(), now());
insert into public.release_overrides (tenant_id, booking_id, reason, approved_by, what) values (pg_temp.co('kinetic'), pg_temp.t('b'), 'TEST', 'TEST', 'DO');
set local session_replication_role = origin;

select pg_temp.be('sid');
select pg_temp.yes('only the bond is missing: ' || public.kl_do_problem(pg_temp.t('b')), public.kl_do_problem(pg_temp.t('b')) ~ '^The DO cannot go out yet\. The factory bond of TEST-BOND GRANITES PRIVATE LIMITED for \d{4}( or \d{4})? is not uploaded\. Upload it in their customer profile, under Documents\.$');
select pg_temp.no(format('select public.kl_issue_do(%L, %L, current_date + 7)', pg_temp.t('b'), 'TEST'), 'factory bond');
select pg_temp.eq('the profile it opens', public.kl_bond_state(pg_temp.t('b')) ->> 'code', 'TEST-BOND');
select pg_temp.eq('the House BL does not ask it', (select count(*) from jsonb_array_elements(public.kl_release_state(pg_temp.t('b')) -> 'rows') r where r ->> 'key' = 'bond' and (r ->> 'bl')::boolean), 0::bigint);

-- what is refused
select pg_temp.no(format('select public.factory_bond_add(%L, %s, %L, %L)', pg_temp.t('party'), pg_temp.y() - 1, pg_temp.f('a.pdf'), '{"bond":true,"year":true,"name":true}'), 'has to be for');
select pg_temp.no(format('select public.factory_bond_add(%L, %s, %L, %L)', pg_temp.t('party'), pg_temp.y() + 2, pg_temp.f('a.pdf'), '{"bond":true,"year":true,"name":true}'), 'has to be for');
select pg_temp.no(format('select public.factory_bond_add(%L, %s, %L, %L)', pg_temp.t('party'), pg_temp.y(), pg_temp.t('party')::text || '/none.pdf', '{"bond":true,"year":true,"name":true}'), 'did not arrive');
select pg_temp.no(format('select public.factory_bond_add(%L, %s, %L, %L)', pg_temp.t('party'), pg_temp.y(), pg_temp.f('a.pdf'), '{"bond":true,"year":false,"name":true}'), 'does not show the year');
select pg_temp.no(format('insert into public.party_documents (tenant_id, party_id, document_name, storage_path, doc_kind) values (%L, %L, ''x'', ''x'', %L)', pg_temp.co('kinetic'), pg_temp.t('party'), 'factory_bond:' || pg_temp.y()), 'under Factory bond');
select pg_temp.be('chi');
select pg_temp.no(format('select public.factory_bond_add(%L, %s, %L, %L, %L)', pg_temp.t('party'), pg_temp.y(), pg_temp.f('a.pdf'), '{"bond":true,"year":true,"name":false}', 'it is fine'), 'does not show the customer');
select pg_temp.be('sid', 'rks');
select pg_temp.no(format('select public.factory_bond_add(%L, %s, %L, %L)', pg_temp.t('party'), pg_temp.y(), pg_temp.f('a.pdf'), '{"bond":true,"year":true,"name":true}'), 'Kinetic only');

-- a bond the customer sends on the portal, or one of the year before, does not count
select pg_temp.back();
insert into public.party_documents (tenant_id, party_id, document_name, storage_path, doc_kind, from_portal, review_status) values (pg_temp.co('kinetic'), pg_temp.t('party'), 'p', 'p', 'factory_bond:' || pg_temp.y(), true, 'Accepted');
insert into public.party_documents (tenant_id, party_id, document_name, storage_path, doc_kind) values (pg_temp.co('kinetic'), pg_temp.t('party'), 'o', 'o', 'factory_bond:' || pg_temp.y() - 1);
select pg_temp.be('sid'); select pg_temp.yes('neither counts', public.kl_do_problem(pg_temp.t('b')) like '%factory bond%');

-- staff put the right one in: the DO goes; taken off: it stops again; put back: it goes
select pg_temp.be('chi');
create temp table d_ as select public.factory_bond_add(pg_temp.t('party'), pg_temp.y(), pg_temp.f('a.pdf'), '{"bond":true,"year":true,"name":true}') id;
select pg_temp.eq('with the bond nothing is missing', public.kl_do_problem(pg_temp.t('b')), null);
select public.remove_party_document((select id from d_), 'TEST');
select pg_temp.yes('taken off, it stops', public.kl_do_problem(pg_temp.t('b')) like '%factory bond%');
select public.restore_party_document((select id from d_));
select pg_temp.eq('put back, it goes', public.kl_do_problem(pg_temp.t('b')), null);

-- the consignee written as the merged customer, and TO ORDER with the notify party
select pg_temp.back(); set local session_replication_role = replica; update public.bookings set consignee = 'TEST Bond Stones' where id = pg_temp.t('b'); set local session_replication_role = origin;
select pg_temp.be('sid'); select pg_temp.eq('a merged name', public.kl_do_problem(pg_temp.t('b')), null);
select pg_temp.back(); set local session_replication_role = replica; update public.bookings set consignee = 'TO ORDER', notify_party = 'TEST-Bond Granites Pvt Ltd' where id = pg_temp.t('b'); set local session_replication_role = origin;
select pg_temp.be('sid'); select pg_temp.eq('to order: the notify party', public.kl_do_problem(pg_temp.t('b')), null);
select pg_temp.yes('the DO is issued', public.kl_issue_do(pg_temp.t('b'), 'TEST', current_date + 7) like '%-D01');
-- last year's DO keeps its year; the next one needs the new year's
select pg_temp.back();
select pg_temp.eq('a day in March', public._bond_years('2027-03-01'), array[2027]); select pg_temp.eq('a day in December', public._bond_years('2026-12-30'), array[2026, 2027]);
set local session_replication_role = replica; update public.kl_delivery_orders set issued_at = make_timestamptz(pg_temp.y() - 1, 6, 1, 0, 0, 0) where booking_id = pg_temp.t('b'); set local session_replication_role = origin;
select pg_temp.eq('a DO of last year asks last year''s bond', (select years from public._kl_bond(pg_temp.t('b'))), array[pg_temp.y() - 1]);
rollback;
