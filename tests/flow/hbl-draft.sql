\pset pager off
-- The HBL draft from the first upload to the HBL on the portal, by the documents desk, in the company of {tenant} (rules 16 and 30 of docs/RKS_PORTAL_RULES.md).
-- Usage: psql -v co=<start of the company's name> -f people.sql -f hbl-draft.sql. rks-day.sh runs it for every company that has the portal rules on.
truncate flow.kept;
select flow.keep('tenant', (select id::text from public.tenants where name ilike :'co' || '%'))\g /dev/null
do $x$
declare t uuid := flow.val('tenant')::uuid; v uuid; r text;
begin
  insert into public.parties (tenant_id, code, legal_name, display_name, party_type, roles) values (t, 'FLOWHBLD', 'FLOW DRAFT BUYER', 'FLOW DRAFT BUYER', 'Local', array['Importer']) returning id into v;
  perform flow.keep('party', v::text);
  set local session_replication_role = replica; -- the booking itself is tested in the other files
  insert into public.ff_shipments (tenant_id, ref, mode, booking_type, customer_id, customer_name, booking_party_id, origin, port_of_loading, destination, commodity, number_of_containers, is_test)
    values (t, 'FLOWDRAFT1', 'Sea FCL', 'Export', v, 'FLOW DRAFT BUYER', v, 'Nhava Sheva', 'Nhava Sheva', 'Jebel Ali', 'GENERAL CARGO', '1', false) returning id into v;
  set local session_replication_role = origin;
  perform flow.keep('ff', v::text);
end $x$;
create or replace function flow.up(p_slot text) returns text language sql stable as $$
  select format('select public.add_ff_doc_file(''{ff}'', %L, ''{tenant}/{ff}/%s-%s.pdf'', ''x.pdf'', 1000, ''application/pdf'')', p_slot, p_slot, (select count(*) from public.ff_doc_files where ff_shipment_id = flow.val('ff')::uuid)) $$;
create or replace function flow.newest(p_slot text) returns text language sql volatile as $$
  with x as (select id from public.ff_doc_files where ff_shipment_id = flow.val('ff')::uuid and slot = p_slot order by version desc limit 1) select flow.keep(p_slot, x.id::text)::text from x $$;

\echo
\echo == HBL DRAFT: :co ==
select flow.does('Chitra', 'uploads the HBL', flow.up('HBL')); select flow.newest('HBL')\g /dev/null
select flow.refused('Chitra', 'send the HBL without a draft', $$select public.set_ff_doc_portal('{HBL}', true)$$, 'Send the HBL draft first%');
select flow.does('Chitra', 'uploads the draft', flow.up('HBL_DRAFT')); select flow.newest('HBL_DRAFT')\g /dev/null
select flow.refused('Chitra', 'send the HBL while the draft has no answer', $$select public.set_ff_doc_portal('{HBL}', true)$$, '%version 1%not gone to the customer yet%');
select flow.refused('Chitra', 'approve the draft before the customer', $$select public.approve_ff_doc_file('{HBL_DRAFT}', true)$$, '%customer has not approved%');
select flow.does('Chitra', 'sends the draft', $$select public.rks_send_hbl_draft_to_portal('{HBL_DRAFT}')$$);
select flow.refused('Chitra', 'send the HBL while the draft waits', $$select public.set_ff_doc_portal('{HBL}', true)$$, '%not approved the HBL draft yet%');
select flow.does('Chitra', 'ticks Customer confirmed on mail', $$select public.rks_hbl_draft_mail_tick('{HBL_DRAFT}', true)$$);
select flow.does('Chitra', 'uploads a newer draft', flow.up('HBL_DRAFT')); select flow.newest('HBL_DRAFT')\g /dev/null
select flow.refused('Chitra', 'send the HBL on the approval of the older draft', $$select public.set_ff_doc_portal('{HBL}', true)$$, '%version 2%not gone to the customer yet%');
select flow.does('Chitra', 'ticks the newer draft', $$select public.rks_hbl_draft_mail_tick('{HBL_DRAFT}', true)$$);
select flow.does('Chitra', 'sends the HBL', $$select public.set_ff_doc_portal('{HBL}', true)$$);
select flow.look('The HBL is on the portal', $$select visible_to_portal::text from public.ff_doc_files where id = '{HBL}'$$, 'true');
