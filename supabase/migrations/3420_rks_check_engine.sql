-- 3420 (W1): the rules behind the weekly RKS system check. Facts only, no guesses.
--  * rks_check_rules is the list of checks: heading, group (correct | missing), department, who normally handles it, what to do, and which reports use it.
--  * Each department has one function that returns the facts of its rules. _rks_check_facts runs them one by one, so a check that breaks never stops the rest;
--    it hands back one row saying so instead.
--  * A later report (a daily one, for example) adds its own rows to rks_check_rules with its own function and its own name in "reports". Nothing here changes.
-- Nobody but the database itself can run or read any of this (3421 adds the one reader). RKS only.

create table if not exists public.rks_check_rules (
  code text primary key,
  grp text not null check (grp in ('correct', 'missing')),
  dept text not null,
  who text not null,
  title text not null,
  fix text not null,
  source regproc not null,
  reports text[] not null default '{weekly}',
  sort integer not null,
  one_week boolean not null default false, -- the fact is about this week only, so it is never called corrected later
  active boolean not null default true
);
alter table public.rks_check_rules enable row level security;
alter table public.rks_check_rules force row level security;
revoke all on public.rks_check_rules from public, anon, authenticated, service_role;

-- who gets the report, and from which day bank money has to be matched (before it, payments were entered by hand when the ERP was started). One row, changed only by SQL.
create table if not exists public.rks_check_settings (
  tenant_id uuid primary key references public.tenants(id),
  recipient uuid not null references auth.users(id),
  weekly_on boolean not null default true,
  bank_from date not null
);
alter table public.rks_check_settings enable row level security;
alter table public.rks_check_settings force row level security;
revoke all on public.rks_check_settings from public, anon, authenticated, service_role;
insert into public.rks_check_settings (tenant_id, recipient, bank_from) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', '2026-12-20') on conflict (tenant_id) do nothing;

create or replace function public._rks_chk_money(p numeric, p_cur text default 'INR') returns text language sql immutable set search_path to 'public' as $$
  select case when coalesce(p_cur, 'INR') = 'INR' then '₹' else p_cur || ' ' end || regexp_replace(to_char(coalesce(p, 0), 'FM99,99,99,99,990.00'), '\.00$', '')
$$;

-- the open bookings every rule starts from: not closed, not on hold, not cancelled, not a test. Sailed = its ETD has passed; cargo loaded before the ETD has not sailed yet.
create or replace function public._rks_chk_open(p_tenant uuid, p_day date)
returns table(id uuid, ref text, btype text, customer text, party_id uuid, etd date, eta date, sailed_on date, arrived_on date, boxes integer, box_rows integer, box_numbers integer)
language sql stable security definer set search_path to 'public' as $$
  select s.id, s.ref, s.booking_type, s.customer_name, s.booking_party_id, d.etd, d.eta,
         case when d.etd < p_day then d.etd when d.etd is null then coalesce(k.sailed, case when s.dsr_on_board <= p_day then s.dsr_on_board end) end,
         coalesce(c.dis, k.arrived),
         case when s.number_of_containers ~ '^\s*[0-9]{1,3}\s*$' then trim(s.number_of_containers)::int end, coalesce(c.n, 0)::int, coalesce(c.nos, 0)::int
    from public.ff_shipments s
    cross join lateral (select coalesce(public.rks_ist_date(s.pol_etd), public.rks_ist_date(s.etd)) etd, coalesce(public.rks_ist_date(s.pod_eta), public.rks_ist_date(s.eta)) eta) d
    left join lateral (select count(*) n, count(nullif(btrim(x.container_no), '')) nos, min(x.discharged_on) dis from public.ff_containers x where x.ff_shipment_id = s.id) c on true
    left join lateral (select max(t.done_on) filter (where l.code = 'exp_sailed') sailed, max(t.done_on) filter (where l.code = 'imp_discharged') arrived
                         from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id
                        where t.ff_shipment_id = s.id and t.unticked_at is null and not coalesce(t.skipped, false) and l.code in ('exp_sailed', 'imp_discharged')) k on true
   where s.tenant_id = p_tenant and s.deleted_at is null and s.closed_at is null and s.parent_id is null and not coalesce(s.lc_closed, false) and not coalesce(s.is_test, false)
     and not coalesce(s.on_hold, false) and coalesce(s.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
$$;

-- Bookings, documents and lifecycle -----------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_chk_bookings(p_tenant uuid, p_day date)
returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select o.*, s.mbl_no, s.hbl_no, s.mbl_freight_terms, s.hbl_freight_terms, s.gross_weight_kg, s.net_weight_kg from public._rks_chk_open(p_tenant, p_day) o join public.ff_shipments s on s.id = o.id),
  k as materialized (
    select t.ff_shipment_id fid, l.code, max(t.done_on) d, max(nullif(btrim(t.note), '')) note from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id join b on b.id = t.ff_shipment_id
     where t.unticked_at is null and not coalesce(t.skipped, false) and l.code in ('imp_bl_draft', 'imp_bl_final', 'imp_do_received', 'imp_do_release_cha') group by 1, 2)
  select 'dates_order', b.id, '', b.ref, 'ETA ' || public._day(b.eta) || ' is before ETD ' || public._day(b.etd), null, '/freight/' || b.id || '?tab=shipment', b.eta || '/' || b.etd from b where b.eta < b.etd
  union all
  select 'weight_order', b.id, '', b.ref, 'Net weight ' || btrim(b.net_weight_kg::text) || ' kg is more than gross ' || btrim(b.gross_weight_kg::text) || ' kg', null, '/freight/' || b.id || '?tab=shipment', b.gross_weight_kg::text || '/' || b.net_weight_kg::text
    from b where btrim(b.gross_weight_kg::text) ~ '^[0-9]+(\.[0-9]+)?$' and btrim(b.net_weight_kg::text) ~ '^[0-9]+(\.[0-9]+)?$'
     and case when btrim(b.gross_weight_kg::text) ~ '^[0-9]+(\.[0-9]+)?$' and btrim(b.net_weight_kg::text) ~ '^[0-9]+(\.[0-9]+)?$' then btrim(b.net_weight_kg::text)::numeric > btrim(b.gross_weight_kg::text)::numeric and btrim(b.gross_weight_kg::text)::numeric > 0 end
  union all
  select 'bl_twice', b.id, x.kind, b.ref, x.kind || ' no. ' || x.no || ' is also on ' || string_agg(o.ref, ', ' order by o.ref), null, '/freight/' || b.id || '?tab=shipment', upper(btrim(x.no))
    from b cross join lateral (values ('MBL', b.mbl_no), ('HBL', b.hbl_no)) x(kind, no)
    join public.ff_shipments o on o.tenant_id = p_tenant and o.id <> b.id and o.deleted_at is null and not coalesce(o.is_test, false) and o.parent_id is distinct from b.id
     and upper(btrim(case x.kind when 'MBL' then o.mbl_no else o.hbl_no end)) = upper(btrim(x.no))
   where nullif(btrim(x.no), '') is not null and (x.kind = 'HBL' or not exists (select 1 from public.ff_shipments p where p.id = o.id and coalesce(p.is_consol_parent, false))) group by b.id, b.ref, x.kind, x.no
  union all
  -- a tick made late often keeps the day of ticking
  select 'steps_order', b.id, 'bl', b.ref, 'BL draft is dated ' || public._day(d.d) || ', after the final BL (' || public._day(f.d) || ')', null, '/freight/' || b.id || '?tab=lifecycle', d.d || '/' || f.d
    from b join k d on d.fid = b.id and d.code = 'imp_bl_draft' join k f on f.fid = b.id and f.code = 'imp_bl_final' where d.d > f.d
  union all
  select 'steps_order', b.id, 'do', b.ref, 'DO received is dated ' || public._day(d.d) || ', after its release to the CHA (' || public._day(f.d) || ')', null, '/freight/' || b.id || '?tab=lifecycle', d.d || '/' || f.d
    from b join k d on d.fid = b.id and d.code = 'imp_do_received' join k f on f.fid = b.id and f.code = 'imp_do_release_cha' where d.d > f.d
  union all
  -- an Admin's pass always carries a reason, so a release with a reason is left out
  select 'do_released_block', b.id, '', b.ref, 'DO released on ' || public._day(k.d) || '. ' || r.why, null, '/freight/' || b.id || '?tab=lifecycle', r.why
    from b join k on k.fid = b.id and k.code = 'imp_do_release_cha' and k.note is null cross join lateral (select public._rks_do_block_reason(b.id) why) r where b.btype = 'Import' and coalesce(r.why, '') <> ''
  union all
  select 'do_not_marked', b.id, '', b.ref, x.n || case when x.n = 1 then ' container has' else ' containers have' end || ' gone out, but the DO is not marked released', null, '/freight/' || b.id || '?tab=lifecycle', ''
    from b join lateral (select count(*) n from public.ff_containers c where c.ff_shipment_id = b.id and coalesce(c.cfs_out_on, c.fpod_out_on, c.empty_dropoff_on) <= p_day) x on x.n > 0
   where b.btype = 'Import' and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id where t.ff_shipment_id = b.id and t.unticked_at is null and l.code = 'imp_do_release_cha')
  union all
  select 'hold_undecided', s.id, '', s.ref, 'On hold as "' || btrim(s.hold_reason) || '", and its ETD ' || public._day(e.etd) || ' has passed', null, '/freight/' || s.id, coalesce(s.hold_reason, '')
    from public.ff_shipments s cross join lateral (select coalesce(public.rks_ist_date(s.pol_etd), public.rks_ist_date(s.etd)) etd) e
   where s.tenant_id = p_tenant and s.deleted_at is null and s.closed_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.on_hold, false) and e.etd < p_day
     and coalesce(s.hold_reason, '') !~* '^(cancelled by customer|number free to reuse)'
  union all
  -- missing: a few days after sailing, so a normal delay is not listed
  select 'bl_number', b.id, '', b.ref, array_to_string(array_remove(array[case when nullif(btrim(b.mbl_no), '') is null then 'MBL' end, case when nullif(btrim(b.hbl_no), '') is null then 'HBL' end], null), ' and ') || case when nullif(btrim(b.mbl_no), '') is null and nullif(btrim(b.hbl_no), '') is null then ' numbers are' else ' number is' end || ' blank, sailed ' || public._day(b.sailed_on),
         null, '/freight/' || b.id || '?tab=shipment', '' from b where b.sailed_on <= p_day - 4 and (nullif(btrim(b.mbl_no), '') is null or nullif(btrim(b.hbl_no), '') is null)
  union all
  select 'eta_blank', b.id, '', b.ref, 'No ETA, sailed ' || public._day(b.sailed_on), null, '/freight/' || b.id || '?tab=shipment', '' from b where b.sailed_on < p_day and b.eta is null
  union all
  select 'terms_blank', b.id, '', b.ref, 'MBL terms are blank', null, '/freight/' || b.id || '?tab=shipment', '' from b where b.sailed_on < p_day and nullif(btrim(b.mbl_freight_terms), '') is null
  union all
  select 'do_file', b.id, '', b.ref, 'DO received is ticked (' || public._day(k.d) || '), but no DO is uploaded', null, '/freight/' || b.id || '?tab=documents', ''
    from b join k on k.fid = b.id and k.code = 'imp_do_received' where not exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = b.id and f.slot = 'DO' and f.deleted_at is null and f.prev_use_id is null)
$$;

-- Containers ----------------------------------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_chk_containers(p_tenant uuid, p_day date)
returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select * from public._rks_chk_open(p_tenant, p_day)),
  c as materialized (select x.*, b.ref bref, b.btype, upper(btrim(x.container_no)) no from public.ff_containers x join b on b.id = x.ff_shipment_id)
  select 'box_number', c.ff_shipment_id, c.no, c.bref, 'Container ' || c.no || ' is not a valid number: a letter or figure in it is mistyped', null, '/freight/' || c.ff_shipment_id || '?tab=containers', '' from c where c.no <> '' and not public.iso6346_valid(c.no)
  union all
  select 'box_twice', c.ff_shipment_id, c.no, c.bref, 'Container ' || c.no || ' is also on ' || string_agg(distinct o.bref, ', '), null, '/freight/' || c.ff_shipment_id || '?tab=containers', ''
    from c join c o on o.no = c.no and o.ff_shipment_id <> c.ff_shipment_id where c.no <> '' group by c.ff_shipment_id, c.no, c.bref
  union all
  select 'box_count', b.id, '', b.ref, 'The booking says ' || b.boxes || ' containers, ' || b.box_rows || ' are entered', null, '/freight/' || b.id || '?tab=containers', b.boxes || '/' || b.box_rows from b where b.box_rows > 0 and b.boxes > 0 and b.boxes <> b.box_rows
  union all
  select 'box_dates', c.ff_shipment_id, c.no, c.bref, 'Container ' || coalesce(nullif(c.no, ''), 'without a number') || ': ' || x.l2 || ' ' || public._day(x.d2) || ' is before ' || x.l1 || ' ' || public._day(x.d1), null, '/mnr-tracking/' || c.ff_shipment_id, x.d1 || '/' || x.d2
    from c cross join lateral (
      select p.l l1, p.d d1, q.l l2, q.d d2 from
        (values (1, 'Port in', c.discharged_on), (2, 'Port out', c.port_out_on), (3, 'ICD in', c.fpod_in_on), (3, 'CFS in', c.cfs_in_on), (4, 'ICD out', c.fpod_out_on), (4, 'CFS out', c.cfs_out_on)) p(n, l, d)
        join (values (2, 'Port out', c.port_out_on), (3, 'ICD in', c.fpod_in_on), (3, 'CFS in', c.cfs_in_on), (4, 'ICD out', c.fpod_out_on), (4, 'CFS out', c.cfs_out_on), (5, 'Empty return', c.empty_dropoff_on)) q(n, l, d) on q.n > p.n and q.d < p.d
       order by q.n, p.n limit 1) x where c.btype = 'Import'
  union all
  select 'box_missing', b.id, '', b.ref, case when b.box_rows = 0 then 'No container is entered' when b.box_numbers = 0 then 'None of the ' || b.box_rows || ' containers has a number' else 'Only ' || b.box_numbers || ' of ' || b.box_rows || ' containers have a number' end || ', sailed ' || public._day(b.sailed_on), null, '/freight/' || b.id || '?tab=containers', ''
    from b where b.sailed_on < p_day and b.box_numbers < greatest(b.box_rows, 1)
  union all
  select 'arrival_dates', b.id, '', b.ref, 'ETA was ' || public._day(b.eta) || '. ' || case when x.n = b.box_rows then 'No container has' else x.n || ' of ' || b.box_rows || ' containers have no' end || case when x.n = b.box_rows then ' a Port in date' else ' Port in date' end, null, '/mnr-tracking/' || b.id, ''
    from b join lateral (select count(*) n from c where c.ff_shipment_id = b.id and c.discharged_on is null) x on x.n > 0 where b.btype = 'Import' and b.eta <= p_day - 4 and b.box_rows > 0
  union all
  select 'free_days', z.ff_id, '', z.ref, z.n || case when z.n = 1 then ' container is' else ' containers are' end || ' here since ' || public._day(z.since) || ' with no last free day', null, '/freight/' || z.ff_id || '?tab=shipment', '' from public._free_days_not_set(p_tenant) z join b on b.id = z.ff_id
$$;

-- which of the line's own invoices a booking has no file for. On a Prepaid MBL the line's freight is paid at the other end, so only the local one is expected.
create or replace function public._rks_line_invoice_missing(p_ff uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  with h as (select d.kind k from public.sales_purchase_docs d where d.ff_shipment_id = p_ff and d.removed_at is null
             union all select case f.slot when 'LINE_FREIGHT_INV' then 'freight' else 'local' end from public.ff_doc_files f
              where f.ff_shipment_id = p_ff and f.slot in ('LINE_FREIGHT_INV', 'LINE_LOCAL_INV') and f.deleted_at is null and f.prev_use_id is null)
  select array_remove(array[
    case when lower(coalesce(s.mbl_freight_terms, '')) = 'collect' and not exists (select 1 from h where k = 'freight') then 'freight' end,
    case when not exists (select 1 from h where k = 'local') then 'local' end], null)
  from public.ff_shipments s where s.id = p_ff
$$;

-- Invoices, payments, bank and Zoho -----------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_chk_accounts(p_tenant uuid, p_day date)
returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select * from public._rks_chk_open(p_tenant, p_day)),
  st as (select coalesce((select x.bank_from from public.rks_check_settings x where x.tenant_id = p_tenant), p_day) bank_from),
  i as materialized (select v.*, coalesce(nullif(v.erp_ref, ''), v.invoice_no) no, '/accounts?invoice=' || v.id lnk from public.invoices v where v.tenant_id = p_tenant and v.type = 'AR' and not coalesce(v.is_test, false)),
  z as materialized (select d.* from public.zoho_books_docs d where d.tenant_id = p_tenant and d.kind = 'invoice' and d.removed_at is null and lower(coalesce(d.status, '')) not in ('void', 'draft')),
  owed as materialized ( -- what is still to be paid on a booking: a proforma counts, because the tax invoice is made only once it is paid
    -- total less received less credit notes, worked out here: 3351 puts credit notes inside _invoice_balance, so taking them off that again would count them twice
    select i.ff_shipment_id fid, string_agg(i.no, ', ' order by i.no) nos, count(*) n from i join b on b.id = i.ff_shipment_id
     where i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and coalesce(i.status, '') <> 'Paid' and (i.doc_kind = 'Tax Invoice' or (i.doc_kind = 'Proforma' and i.made_in_erp))
       and coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) + least(public._note_adjust(i.id), 0) > 0.005 group by 1),
  bank as materialized (select t.*, public._bank_txn_left(p_tenant, t.txn_id) lft from public.zoho_bank_txns t cross join st where t.tenant_id = p_tenant and t.removed_at is null and t.direction = 'in' and t.date >= st.bank_from - 7),
  twin as materialized (select a.txn_id, x.txn_id txn2, a.payee, a.amount, a.currency, a.date d1, x.date d2 from bank a join bank x on x.account_id = a.account_id and x.amount = a.amount and x.txn_id <> a.txn_id and x.date between a.date and a.date + 5
     and left(upper(regexp_replace(coalesce(x.description, ''), '\s', '', 'g')), 30) = left(upper(regexp_replace(coalesce(a.description, ''), '\s', '', 'g')), 30) and coalesce(a.description, '') ~ '[0-9]{3}' and (x.date > a.date or x.txn_id > a.txn_id)),
  arrived as (select b.* from b where b.btype = 'Import' and coalesce(b.arrived_on, b.eta) <= p_day - 4),
  lined as (select b.id, public._rks_line_invoice_missing(b.id) miss from arrived b where coalesce(b.arrived_on, b.eta) <= p_day - 7 and exists (select 1 from i where i.ff_shipment_id = b.id and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')))
  -- up to one rupee is a round-off (3302), not a fault
  select 'paid_open_zoho', i.id, '', i.no, public._rks_chk_money(z.balance, z.currency) || case when z.balance >= z.total then ', the whole invoice,' else '' end || ' is open in Zoho', null, i.lnk, ''
    from i join z on z.balance > 1 and lower(z.status) <> 'paid' and (z.zoho_id = i.zoho_invoice_id or (i.zoho_invoice_id is null and upper(btrim(z.number)) = upper(btrim(i.no))))
   where i.deleted_at is null and i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')
     and (i.status = 'Paid' or (public._invoice_balance(i.id) <= 0.005 and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)))
  union all
  select 'deleted_live_zoho', i.id, '', i.no, 'Deleted here on ' || public._day(public.rks_ist_date(i.deleted_at)) || ', but still in Zoho as ' || lower(z.status) || ' (' || public._rks_chk_money(z.total, z.currency) || ')', null, '/accounts?tab=deleted', ''
    from i join z on z.zoho_id = i.zoho_invoice_id where i.deleted_at is not null and not exists (select 1 from i j where j.deleted_at is null and (j.zoho_invoice_id = i.zoho_invoice_id or upper(btrim(j.no)) = upper(btrim(i.no))))
  union all
  select 'over_bank', null, t.txn_id, coalesce(nullif(t.payee, ''), 'Bank line'), 'Payments of ' || public._rks_chk_money(x.s, t.currency) || ' are entered from one transfer of ' || public._rks_chk_money(t.amount, t.currency) || ' (' || public._day(t.date) || '): ' || x.nos, null, '/finance/bank', x.s::text
    from bank t join lateral (select sum(r.amount) s, count(*) n, string_agg(r.doc_no, ', ' order by r.doc_no) nos from public._bank_line_receipts(p_tenant, t.txn_id) r) x on x.s > t.amount + greatest(x.n, 1)
  union all
  select 'bank_twice', null, w.txn_id, coalesce(nullif(w.payee, ''), 'Bank line'), public._rks_chk_money(w.amount, w.currency) || ' is in the bank feed twice with the same bank text, ' || public._day(w.d1) || ' and ' || public._day(w.d2), null, '/finance/bank', '' from twin w
  union all
  select 'paid_step', b.id, '', b.ref, o.nos || case when o.n = 1 then ' is' else ' are' end || ' not paid', null, '/freight/' || b.id || '?tab=lifecycle', o.nos
    from b join owed o on o.fid = b.id where exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id where t.ff_shipment_id = b.id and t.unticked_at is null and not coalesce(t.skipped, false) and l.code in ('imp_payment', 'exp_payment'))
  union all
  -- only invoices that began as a proforma here: the old invoices entered again in December keep their real dates
  select 'invoice_date_order', i.id, '', i.no, 'Dated ' || public._day(i.invoice_date) || ', before ' || p.no || ' (' || public._day(p.invoice_date) || ')', null, i.lnk, i.invoice_date || '/' || p.invoice_date
    from i join lateral (select j.no, j.invoice_date from i j where j.series is not distinct from i.series and j.fy_code is not distinct from i.fy_code and j.doc_kind = 'Tax Invoice' and j.deleted_at is null and j.proforma_no is not null and j.seq < i.seq order by j.seq desc limit 1) p on p.invoice_date > i.invoice_date
   where i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.proforma_no is not null
  union all
  -- missing. The same last day as the Finance list: 15 days, or the end of the month
  select 'not_in_zoho', i.id, '', i.no, i.doc_kind || ' of ' || public._day(i.invoice_date) || ' (' || public._rks_chk_money(coalesce(i.grand_total, i.total_inr), i.currency) || ') is not in Zoho', null, i.lnk, ''
    from i where i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note') and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test) and nullif(btrim(i.zoho_invoice_id), '') is null
     and p_day > least(i.invoice_date + 15, (date_trunc('month', i.invoice_date) + interval '1 month - 1 day')::date)
  union all
  select 'not_in_erp', null, z.zoho_id, z.number, z.party_name || ', ' || public._rks_chk_money(z.total, z.currency) || ' of ' || public._day(z.doc_date) || ', is in Zoho (' || lower(z.status) || ') but not here', null, '/accounts', ''
    from z where z.doc_date >= (select min(i.invoice_date) from i where i.doc_kind = 'Tax Invoice' and i.deleted_at is null) and z.doc_date <= p_day - 3
     and not exists (select 1 from i where i.zoho_invoice_id = z.zoho_id or upper(btrim(i.no)) = upper(btrim(z.number)))
  union all
  select 'bank_not_tied', null, t.txn_id, coalesce(nullif(t.payee, ''), 'Bank line'), case when t.lft < t.amount then public._rks_chk_money(t.lft, t.currency) || ' of ' else '' end || public._rks_chk_money(t.amount, t.currency) || ' received on ' || public._day(t.date) || ' is not matched to an invoice'
         || coalesce('. Typed by hand from it: ' || (select string_agg(r.doc_no, ', ' order by r.doc_no) from public._bank_line_receipts(p_tenant, t.txn_id) r where r.by_hand), ''), null, '/finance/bank', t.lft::text
    from bank t cross join st where t.date >= st.bank_from and t.date <= p_day - 2 and t.lft >= 1 and not exists (select 1 from twin w where w.txn2 = t.txn_id)
  union all
  select 'proforma_not_sent', i.id, '', i.no, coalesce(i.party_name || ', ', '') || public._rks_chk_money(coalesce(i.grand_total, i.total_inr), i.currency) || ', made ' || public._day(public.rks_ist_date(i.created_at)) || case when a.d is null then ', not sent' else ', came back on ' || public._day(a.d) || ' and was not sent again' end, null, i.lnk, ''
    from i left join lateral (select max(public.rks_ist_date(coalesce(x.closed_at, x.sent_at))) d, bool_or(x.status in ('Waiting', 'Approved')) live from public.rks_invoice_approvals x where x.invoice_id = i.id) a on true
   where i.deleted_at is null and i.made_in_erp and i.doc_kind = 'Proforma' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and coalesce(a.d, public.rks_ist_date(i.created_at)) <= p_day - 3 and a.live is not true
  union all
  -- the tax invoice is made once the proforma is paid
  select 'tax_invoice_due', i.id, '', i.no, coalesce(i.party_name || ', ', '') || public._rks_chk_money(coalesce(i.grand_total, i.total_inr), i.currency) || ', paid on ' || public._day(x.d), null, i.lnk, ''
    from i join lateral (select max(r.received_on) d, max(public.rks_ist_date(r.created_at)) typed from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null) x on x.typed <= p_day - 3
   where i.deleted_at is null and i.made_in_erp and i.doc_kind = 'Proforma' and coalesce(i.status, '') not in ('Cancelled', 'Void') and coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) <= 0.005
  union all
  select 'no_zoho_item', i.id, x.n, i.no, '"' || x.n || '" cannot go to Zoho', null, i.lnk, ''
    from i join lateral (select distinct btrim(l.particulars) n from public.invoice_lines l where l.invoice_id = i.id and nullif(btrim(l.particulars), '') is not null
                          and not exists (select 1 from public.invoice_items q where q.id = l.item_id and q.zoho_item_id_rks is not null) and public._zoho_item_by_name(p_tenant, l.particulars) is null) x on true
   where i.deleted_at is null and i.made_in_erp and nullif(btrim(i.zoho_invoice_id), '') is null and i.doc_kind in ('Proforma', 'Tax Invoice') and coalesce(i.status, '') not in ('Cancelled', 'Void')
  union all
  select 'sales_invoice', a.id, '', a.ref, 'Arrived ' || public._day(coalesce(a.arrived_on, a.eta)) || ', no ' || array_to_string(m.k, ' or ') || ' invoice to the customer', null, '/freight/' || a.id || '?tab=invoicing', array_to_string(m.k, ',')
    from arrived a cross join lateral (select public._rks_sales_missing(a.id) k) m where cardinality(m.k) > 0
  union all
  select 'line_invoice', a.id, '', a.ref, 'Customer is invoiced, but the line''s ' || array_to_string(l.miss, ' and ') || case when cardinality(l.miss) = 1 then ' invoice is' else ' invoices are' end || ' not uploaded', null, '/freight/' || a.id || '?tab=invoicing', array_to_string(l.miss, ',') from arrived a join lined l on l.id = a.id where cardinality(l.miss) > 0
  union all
  select 'line_invoice_blank', b.id, '', b.ref, x.n || case when x.n = 1 then ' line invoice has' else ' line invoices have' end || ' no number or amount', null, '/freight/' || b.id || '?tab=invoicing', ''
    from b join lateral (select count(*) n from public.sales_purchase_docs d where d.ff_shipment_id = b.id and d.removed_at is null and d.kind in ('freight', 'local') and (nullif(btrim(d.vendor_invoice_no), '') is null or d.inv_total is null) and public.rks_ist_date(d.created_at) <= p_day - 1) x on x.n > 0
$$;
-- Rates and agents (admins only see these figures; the report has one reader) ---------------------------------------------------------------------------
create or replace function public._rks_chk_admin(p_tenant uuid, p_day date)
returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select * from public._rks_chk_open(p_tenant, p_day))
  select 'rates', b.id, '', b.ref, case when r.n is null then 'Sell and buy are not entered' when not r.sell then 'Sell is not entered' else 'Buy is not entered' end, null, '/freight/' || b.id || '?tab=rates', ''
    from b left join lateral (select count(*) n, bool_and(x.sell_rate > 0) sell, bool_and(x.buy_rate > 0) buy from public.ff_agent_rates x where x.ff_shipment_id = b.id having count(*) > 0) r on true
   where b.sailed_on < p_day and (r.n is null or not r.sell or not r.buy)
  union all
  select 'agent_country', a.id, '', a.name, 'A rebate debit note cannot be raised without it', null, '/agents/' || a.id, ''
    from public.agents a left join public.parties p on p.id = a.party_id
   where a.tenant_id = p_tenant and coalesce(nullif(btrim(a.country), ''), nullif(btrim(p.country), '')) is null and exists (select 1 from b join public.ff_shipments s on s.id = b.id where s.agent_ref = a.id)
  union all
  select 'lut_blank', c.tenant_id, '', 'Company settings', 'A rebate debit note cannot be raised without it', null, '/settings?tab=company', '' from public.company_settings c where c.tenant_id = p_tenant and nullif(btrim(c.lut_number), '') is null
  union all
  -- Monday to Friday: no rate has ever been entered on a Saturday
  select 'usd_rate', null, '', 'USD rate', 'No rate entered on ' || string_agg(to_char(g.d, 'Dy DD/MM'), ', ' order by g.d), null, '/home', string_agg(g.d::text, ',' order by g.d)
    from (select x::date d from generate_series(p_day - 6, p_day, interval '1 day') x) g
   where extract(isodow from g.d) < 6 and not exists (select 1 from public.holidays h where h.tenant_id = p_tenant and h.holiday_date = g.d)
     and not exists (select 1 from public.fx_rates f where f.tenant_id = p_tenant and f.currency = 'USD' and f.rate_date = g.d) having count(*) > 0
$$;

-- Customers -----------------------------------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_chk_customers(p_tenant uuid, p_day date)
returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select party_id, count(*) n, string_agg(ref, ', ' order by ref) refs from public._rks_chk_open(p_tenant, p_day) where party_id is not null group by 1),
  p as materialized (select x.*, coalesce(nullif(btrim(x.display_name), ''), x.legal_name) nm, '/customers/' || x.id lnk from public.parties x where x.tenant_id = p_tenant and x.merged_into is null and not coalesce(x.is_test, false) and coalesce(x.status, 'Active') = 'Active')
  select 'gstin_wrong', p.id, '', p.nm, 'GSTIN ' || p.gstin || ' is not a valid number: a letter or figure in it is mistyped', null, p.lnk, p.gstin from p where nullif(btrim(p.gstin), '') is not null and not public._gstin_ok(upper(btrim(p.gstin)))
  union all
  select 'gst_treatment', p.id, '', p.nm, 'Has GSTIN ' || p.gstin || ', but is saved as not registered for GST', null, p.lnk, p.gstin from p where nullif(btrim(p.gstin), '') is not null and p.gst_treatment = 'business_none'
  union all
  select 'customer_blank', p.id, '', p.nm, array_to_string(array_remove(array[case when nullif(btrim(p.gstin), '') is null then 'GSTIN' end, case when coalesce(nullif(btrim(p.address_line), ''), nullif(btrim(p.address_raw), '')) is null then 'address' end], null), ' and ')
         || ' not filled, ' || b.n || ' running booking' || case when b.n = 1 then '' else 's' end, null, p.lnk, ''
    from p join b on b.party_id = p.id where (nullif(btrim(p.gstin), '') is null and p.gst_none_confirmed_at is null) or coalesce(nullif(btrim(p.address_line), ''), nullif(btrim(p.address_raw), '')) is null
  union all
  -- papers count as soon as staff upload them; an Admin's exemption counts too
  select 'kyc', p.id, '', p.nm, case when g.missing = '{}' then 'Papers missing' when g.missing = array['Firm type not set'] then 'Firm type not set' else 'Missing: ' || array_to_string(g.missing, ', ') end, null, p.lnk, '' from p join b on b.party_id = p.id cross join lateral public.party_kyc_gate_row(p.id) g where g.status in ('Partial', 'None') and g.override_id is null
$$;

-- The list of checks. The order is the order on the page and in the PDF: money first.
insert into public.rks_check_rules (sort, code, grp, dept, who, title, fix, source) values
  (10, 'paid_open_zoho', 'correct', 'Accounts', 'Sudarshan', 'Paid here, still open in Zoho', 'Enter the payment in Zoho. If the money never came, void the payment here.', 'public._rks_chk_accounts'),
  (20, 'deleted_live_zoho', 'correct', 'Accounts', 'Sudarshan', 'Deleted here, still in Zoho', 'Void it in Zoho, or restore it here.', 'public._rks_chk_accounts'),
  (30, 'over_bank', 'correct', 'Accounts', 'Sudarshan', 'Payments add up to more than the bank received', 'Read the payment advice. If TDS was cut, void that payment and enter it again with the TDS.', 'public._rks_chk_accounts'),
  (40, 'bank_twice', 'correct', 'Accounts', 'Sudarshan', 'The same bank receipt twice', 'Check the bank statement, and remove the extra one in Zoho.', 'public._rks_chk_accounts'),
  (50, 'do_released_block', 'correct', 'Bookings', 'Chitra', 'DO released, but an invoice is missing or unpaid', 'Collect the payment, or an admin records why it was released.', 'public._rks_chk_bookings'),
  (60, 'do_not_marked', 'correct', 'Bookings', 'Chitra', 'Containers are out, DO not marked released', 'Tick "DO release to CHA" on the Lifecycle with the real date.', 'public._rks_chk_bookings'),
  (70, 'paid_step', 'correct', 'Accounts', 'Sudarshan', 'Payment received is ticked, money is still due', 'Untick Payment received until every invoice is paid. If a proforma is not needed, delete it.', 'public._rks_chk_accounts'),
  (80, 'gstin_wrong', 'correct', 'Customers', 'Chitra', 'Wrong GSTIN', 'Copy the GSTIN from the certificate again.', 'public._rks_chk_customers'),
  (90, 'gst_treatment', 'correct', 'Customers', 'Sudarshan', 'GST registration does not match the GSTIN', 'Change the customer to registered for GST.', 'public._rks_chk_customers'),
  (100, 'invoice_date_order', 'correct', 'Accounts', 'Sudarshan', 'Tax invoice dated before the number ahead of it', 'Check the date. If it is right, press This is fine.', 'public._rks_chk_accounts'),
  (110, 'box_number', 'correct', 'Containers', 'Dhananjay', 'Wrong container number', 'Copy the number from the BL again.', 'public._rks_chk_containers'),
  (120, 'box_twice', 'correct', 'Containers', 'Dhananjay', 'Same container on two open bookings', 'Remove it from the wrong booking.', 'public._rks_chk_containers'),
  (130, 'box_count', 'correct', 'Containers', 'Chitra', 'Number of containers does not match', 'Correct the count, or add the missing containers.', 'public._rks_chk_containers'),
  (140, 'box_dates', 'correct', 'Containers', 'Dhananjay', 'Container dates out of order', 'Correct the date that is wrong.', 'public._rks_chk_containers'),
  (150, 'dates_order', 'correct', 'Bookings', 'Chitra', 'ETA is before ETD', 'Correct the voyage dates.', 'public._rks_chk_bookings'),
  (160, 'weight_order', 'correct', 'Bookings', 'Chitra', 'Net weight is more than gross weight', 'Correct the weights from the BL.', 'public._rks_chk_bookings'),
  (170, 'bl_twice', 'correct', 'Bookings', 'Chitra', 'Same BL number on two bookings', 'Correct the BL number on the wrong booking.', 'public._rks_chk_bookings'),
  (180, 'steps_order', 'correct', 'Bookings', 'Chitra', 'Lifecycle dates out of order', 'Put the real date on the step that was ticked late.', 'public._rks_chk_bookings'),
  (190, 'hold_undecided', 'correct', 'Bookings', 'Chitra', 'On hold, and nobody has decided', 'Pick "Cancelled by customer" or "Number free to reuse", or take it off hold.', 'public._rks_chk_bookings'),
  (200, 'sales_invoice', 'missing', 'Accounts', 'Sudarshan', 'Arrived, customer not invoiced', 'Make the proforma.', 'public._rks_chk_accounts'),
  (210, 'proforma_not_sent', 'missing', 'Accounts', 'Sudarshan', 'Proforma not sent for approval', 'Send it for approval, or delete it.', 'public._rks_chk_accounts'),
  (215, 'tax_invoice_due', 'missing', 'Accounts', 'Sudarshan', 'Paid, but no tax invoice', 'Make the tax invoice from the proforma.', 'public._rks_chk_accounts'),
  (220, 'bank_not_tied', 'missing', 'Accounts', 'Sudarshan', 'Money received, not matched', 'Match it to its invoices in the bank feed.', 'public._rks_chk_accounts'),
  (230, 'not_in_zoho', 'missing', 'Accounts', 'Sudarshan', 'Not in Zoho', 'Press Link to Zoho.', 'public._rks_chk_accounts'),
  (240, 'not_in_erp', 'missing', 'Accounts', 'Sudarshan', 'In Zoho, not in the ERP', 'Make it here with the same number, or void it in Zoho.', 'public._rks_chk_accounts'),
  (250, 'no_zoho_item', 'missing', 'Accounts', 'Sudarshan', 'Charge has no Zoho item', 'Add the item in Zoho, or pick another charge.', 'public._rks_chk_accounts'),
  (260, 'line_invoice', 'missing', 'Accounts', 'Sudarshan', 'The line''s invoice is missing', 'Upload it on the booking.', 'public._rks_chk_accounts'),
  (270, 'line_invoice_blank', 'missing', 'Accounts', 'Sudarshan', 'Line invoice without number or amount', 'Open the booking''s purchases so the file is read, or type them in.', 'public._rks_chk_accounts'),
  (280, 'free_days', 'missing', 'Containers', 'Dhananjay', 'Free days not set, containers are here', 'Type the free days, or upload the DO.', 'public._rks_chk_containers'),
  (290, 'arrival_dates', 'missing', 'Containers', 'Dhananjay', 'ETA has passed, no Port in date', 'Enter the Port in dates, or correct the ETA.', 'public._rks_chk_containers'),
  (300, 'box_missing', 'missing', 'Containers', 'Chitra', 'Sailed without container numbers', 'Enter the container numbers.', 'public._rks_chk_containers'),
  (310, 'bl_number', 'missing', 'Bookings', 'Chitra', 'Sailed without a BL number', 'Enter the BL number.', 'public._rks_chk_bookings'),
  (320, 'eta_blank', 'missing', 'Bookings', 'Chitra', 'Sailed without an ETA', 'Enter the ETA.', 'public._rks_chk_bookings'),
  (330, 'do_file', 'missing', 'Bookings', 'Chitra', 'DO not uploaded', 'Upload the DO.', 'public._rks_chk_bookings'),
  (340, 'rates', 'missing', 'Rates', 'Siddharth, Seema, Capt. Khurana', 'Sailed without sell or buy', 'Enter the rates.', 'public._rks_chk_admin'),
  (350, 'terms_blank', 'missing', 'Bookings', 'Chitra', 'Sailed without Collect or Prepaid', 'Choose Collect or Prepaid for the MBL.', 'public._rks_chk_bookings'),
  (360, 'customer_blank', 'missing', 'Customers', 'Chitra', 'Customer details missing', 'Ask the customer and fill them in.', 'public._rks_chk_customers'),
  (370, 'kyc', 'missing', 'Customers', 'Chitra', 'KYC not complete', 'Upload the papers, or an admin gives an exemption.', 'public._rks_chk_customers'),
  (380, 'usd_rate', 'missing', 'Rates', 'Sudarshan', 'USD rate not entered', 'Enter the rate from the $ button.', 'public._rks_chk_admin'),
  (390, 'agent_country', 'missing', 'Rates', 'Siddharth, Seema', 'The agent''s country is blank', 'Fill it on the agent''s page.', 'public._rks_chk_admin'),
  (400, 'lut_blank', 'missing', 'Rates', 'Siddharth', 'LUT number is blank', 'Fill it in Company settings.', 'public._rks_chk_admin')
on conflict (code) do update set sort = excluded.sort, grp = excluded.grp, dept = excluded.dept, who = excluded.who, title = excluded.title, fix = excluded.fix, source = excluded.source;
update public.rks_check_rules set one_week = true where code = 'usd_rate';

-- Every fact for one report. item_key names the fault and its record (it counts the weeks); mark is the value itself, so "This is fine" covers that value only.
-- A function that breaks gives one row with failed = its message, and the others still run.
create or replace function public._rks_check_facts(p_tenant uuid, p_day date, p_report text default 'weekly')
returns table(rule text, item_key text, mark text, item uuid, ref text, what text, should text, link text, failed text)
language plpgsql stable security definer set search_path to 'public' as $$
declare r record;
begin
  if not public.is_rks_tenant(p_tenant) then return; end if;
  for r in select q.source::text src, array_agg(q.code) codes from public.rks_check_rules q where q.active and p_report = any (q.reports) group by 1 order by 1 loop
    begin
      return query execute format($q$select f.rule, f.rule || ':' || coalesce(f.item::text, '') || case when f.sub <> '' then ':' || f.sub else '' end, coalesce(f.mark, ''), f.item, f.ref, f.what, f.should, f.link, null::text
                                      from %s($1, $2) f where f.rule = any ($3)$q$, r.src) using p_tenant, p_day, r.codes;
    exception when others then
      return query select c, null::text, ''::text, null::uuid, null::text, null::text, null::text, null::text, sqlerrm from unnest(r.codes) c;
    end;
  end loop;
end $$;

do $x$
declare r record;
begin
  for r in select p.oid::regprocedure f from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like '\_rks\_chk\_%' or p.proname in ('_rks_check_facts', '_rks_line_invoice_missing')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.f);
  end loop;
end $x$;
