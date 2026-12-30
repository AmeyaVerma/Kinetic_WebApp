-- 4055 (kr/101, 30 Dec 2026): siddharth: "scan the MBL for prepaid/collect and HBL for prepaid/collect to compare it to the booking and let us know". RKS and Kinetic
-- freight bookings. Undo: 4055_undo.sql. Before the website. The BLs are read already when they are uploaded (bl_checks, bl_auto_reads); this only compares, it changes no booking.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4055 and signature = '(done)') then raise exception '4055 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again

-- The newest MBL and HBL of each booking, the final one before a draft, a file moved from another use left out. A BL whose terms could not be read is not guessed.
create function public._bl_terms(p_tenant uuid, p_ff uuid default null)
returns table (id uuid, ref text, bl text, draft boolean, file_id uuid, says text, booked text)
language sql stable security definer set search_path = '' as $f$
  select s.id, s.ref, l.bl, l.slot like '%DRAFT', l.fid, l.says, b.booked from public.ff_shipments s
   cross join lateral (
     select distinct on (left(f.slot, 3)) left(f.slot, 3) bl, f.slot, f.id fid,
            public._freight_terms(coalesce((select c.read ->> 'freight_terms' from public.bl_checks c where c.doc_file_id = f.id order by c.created_at desc limit 1),
                     (select a.read ->> 'freight_terms' from public.bl_auto_reads a where a.doc_file_id = f.id and a.outcome = 'read' order by a.reader_version desc limit 1))) says
       from public.ff_doc_files f where f.ff_shipment_id = s.id and f.slot in ('MBL', 'MBL_DRAFT', 'HBL', 'HBL_DRAFT') and f.deleted_at is null and f.status <> 'Superseded' and f.prev_use_id is null
      order by left(f.slot, 3), f.slot like '%DRAFT', f.uploaded_at desc, f.version desc) l
   cross join lateral (select public._freight_terms(case l.bl when 'HBL' then s.hbl_freight_terms else coalesce(nullif(btrim(s.mbl_freight_terms), ''), s.freight_terms) end) booked) b
   where s.tenant_id = p_tenant and (p_ff is null or s.id = p_ff) and s.deleted_at is null and l.says in ('Prepaid', 'Collect') and l.says is distinct from b.booked $f$;
revoke all on function public._bl_terms(uuid, uuid) from public, anon, authenticated;

-- one booking, for its screen
create function public.bl_terms_check(p_ff uuid) returns jsonb language sql stable security definer set search_path = '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('bl', t.bl, 'draft', t.draft, 'file', t.file_id, 'says', t.says, 'booked', t.booked) order by t.bl desc), '[]'::jsonb)
    from public._bl_terms(public.auth_tenant_id(), p_ff) t
   where public.auth_role() is distinct from 'customer' and public.acc_gate_any(array['rb.overview.view', 'rb.shipment.view', 'rb.documents.view'], false) $f$;
revoke all on function public.bl_terms_check(uuid) from public, anon;
grant execute on function public.bl_terms_check(uuid) to authenticated;

-- and in the morning summary of whoever does the documents
create function public._rks_mng_terms(p_tenant uuid, p_day date)
returns table (rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path = '' as $f$
  select 'm_bl_terms', 'm_bl_terms:' || o.id, string_agg(t.bl || t.says || coalesce(t.booked, ''), ',' order by t.bl), o.id, o.ref,
         concat_ws(', ', public._rks_mng_n(nullif(o.boxes, 0), 'container'), o.customer) || ': ' ||
           string_agg('the ' || t.bl || ' says ' || t.says || case when t.booked is null then ', the booking is blank' else ', the booking says ' || t.booked end, '; ' order by t.bl desc),
         null::text, case when bool_or(t.booked is not null) then 'Wrong' else 'Blank' end, case when bool_or(t.booked is not null) then 'red' else 'amber' end, false,
         case when bool_or(t.booked is not null) then 10 else 330 end, '/freight/' || o.id || '?tab=overview'
    from public._rks_chk_open(p_tenant, p_day) o join public._bl_terms(p_tenant) t on t.id = o.id group by o.id, o.ref, o.boxes, o.customer $f$;
revoke all on function public._rks_mng_terms(uuid, date) from public, anon, authenticated;
insert into public.rks_check_rules (code, grp, dept, who, title, fix, source, reports, sort, companies)
values ('m_bl_terms', 'correct', 'Documents and delivery orders', 'Chitra', 'Prepaid or Collect on the BL', 'Correct the booking, or get the BL corrected.', 'public._rks_mng_terms'::regproc, '{morning}', 2005, '{rks,kinetic}');

insert into public._functions_before (migration, signature, body) values (4055, '(done)', 'select 1');
notify pgrst, 'reload schema';
