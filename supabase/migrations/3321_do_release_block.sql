-- 3321 (RKS audit F6, F23, F78, F122). One DO release rule for RKS, in _rks_do_block_reason, asked at the Lifecycle step "DO release to CHA":
--  * blocked while the freight invoice or the local invoice is not made yet, or any invoice is not paid (F122). An import on Prepaid HBL terms
--    waits for an Admin too: staff type the terms, so the word Prepaid alone cannot open the DO. It does not keep such a booking from closing;
--  * a credit note no longer counts as money by itself: it lifts the block only after an Admin says yes to it here (F6). The note itself needs no approval;
--  * marking the step "Not applicable" is a release too: only an Admin, with a reason (F23);
--  * an Admin still passes it with a reason, in that one place. The second button "Override release" (which never unlocked the step) is refused for RKS (F78);
--  * "Freight invoice raised" / "Local invoice raised" need an issued invoice of that kind, not just any invoice (F122).
-- Kinetic and Fedrex: nothing changes.

create table if not exists public.do_credit_yes (
  invoice_id uuid primary key references public.invoices(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  said_by uuid not null, said_by_name text, note text, said_at timestamptz not null default now()
);
alter table public.do_credit_yes enable row level security;
revoke all on public.do_credit_yes from public, anon, authenticated;
create index if not exists do_credit_yes_ff on public.do_credit_yes (ff_shipment_id);

-- credit notes on this booking's invoices that no Admin has said yes to, and whose invoice is not covered by money alone
create or replace function public._rks_do_credits_waiting(p_ff uuid) returns table (note_id uuid, note_ref text, against_ref text) language sql stable security definer set search_path to 'public' as $$
  select n.id, coalesce(n.erp_ref, n.invoice_no), coalesce(i.erp_ref, i.invoice_no)
    from public.invoices i join public.invoices n on n.against_invoice_id = i.id
   where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void')
     and n.doc_kind = 'Credit Note' and n.locked_at is not null and n.deleted_at is null and coalesce(n.status, '') not in ('Cancelled', 'Void')
     and not exists (select 1 from public.do_credit_yes y where y.invoice_id = n.id)
     and coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id)
         + coalesce((select sum(case d.doc_kind when 'Debit Note' then 1 else -1 end * coalesce(d.grand_total, d.total_inr, 0)) from public.invoices d
                      where d.against_invoice_id = i.id and d.doc_kind in ('Credit Note', 'Debit Note') and d.locked_at is not null and d.deleted_at is null
                        and coalesce(d.status, '') not in ('Cancelled', 'Void') and (d.doc_kind = 'Debit Note' or exists (select 1 from public.do_credit_yes y where y.invoice_id = d.id))), 0) > 0.005
$$;
revoke all on function public._rks_do_credits_waiting(uuid) from public, anon, authenticated;

-- which of the two sales invoices is not on the booking yet: 'freight', 'local'
-- Exports are often billed on one invoice, freight and local charges together: one with terminal handling or DO charges on it counts as the local invoice too
create or replace function public._rks_invoice_kinds(p_inv uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select array_remove(array[public._invoice_bill_type(p_inv), case when exists (select 1 from public.invoice_lines l where l.invoice_id = p_inv
    and l.particulars ~* '(terminal handling|\mTHC\M|delivery order|\mDO fee)') then 'local' end], null)
$$;
revoke all on function public._rks_invoice_kinds(uuid) from public, anon, authenticated;
create or replace function public._rks_sales_missing(p_ff uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  with k as (select distinct unnest(public._rks_invoice_kinds(i.id)) as kind from public.invoices i
              where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null
                and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
                  or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void'))))
  select array_remove(array[
    case when not exists (select 1 from k where kind = 'freight') and not (s.booking_type = 'Import' and lower(coalesce(s.hbl_freight_terms, '')) = 'prepaid') then 'freight' end,
    case when not exists (select 1 from k where kind = 'local') then 'local' end], null)
  from public.ff_shipments s where s.id = p_ff
$$;
revoke all on function public._rks_sales_missing(uuid) from public, anon, authenticated;

create or replace function public._rks_do_block_reason(p_ff uuid) returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid; v_open text; v_cn text; m text[]; v text[] := '{}';
begin
  select f.tenant_id into v_t from public.ff_shipments f where f.id = p_ff;
  if v_t is null or not public._rks_tenant(v_t) then return ''; end if;
  m := public._rks_sales_missing(p_ff);
  if not 'freight' = any (m) and not exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and public._invoice_bill_type(i.id) = 'freight'
        and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')) or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void')))) then
    if 'local' = any (m) then m := m || 'freight'::text; else v := v || 'There is no freight invoice, because the HBL says Prepaid.'::text; end if;
  end if;
  if m @> array['freight', 'local'] then v := v || 'No invoice is raised on this booking yet.'::text;
  elsif 'freight' = any (m) then v := v || 'The freight invoice is not made yet.'::text;
  elsif 'local' = any (m) then v := v || 'The local invoice is not made yet.'::text; end if;
  select string_agg(note_ref || ' on ' || against_ref, ', ' order by note_ref) into v_cn from public._rks_do_credits_waiting(p_ff);
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'an invoice'), ', ' order by i.invoice_date, coalesce(i.erp_ref, i.invoice_no)) into v_open
    from public.invoices i
   where i.tenant_id = v_t and i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null
     and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
       or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void')))
     and not (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid'
           or (coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) - public._invoice_settled(i.id) <= 0.005
               and not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)));
  if v_open is not null then v := v || ('Payment is still pending on ' || v_open || '.'); end if;
  if v_cn is not null then v := v || ('An Admin has to say yes to the credit note first: ' || v_cn || '.'); end if;
  return array_to_string(v, ' ');
end $function$;

-- the Admin's yes. Kept with who, when and the note; a new credit note later needs its own yes
create or replace function public.rks_do_credit_yes(p_ff uuid, p_note text) returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; n int;
begin
  if not public.is_admin() then raise exception 'Only an Admin can say yes to a credit note for the DO.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_ten and deleted_at is null) or not public.is_rks_tenant(v_ten) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.do_credit_yes (invoice_id, tenant_id, ff_shipment_id, said_by, said_by_name, note)
  select w.note_id, v_ten, p_ff, auth.uid(), coalesce(v_me, 'Admin'), nullif(trim(coalesce(p_note, '')), '') from public._rks_do_credits_waiting(p_ff) w on conflict do nothing;
  get diagnostics n = row_count;
  if n > 0 then perform public.audit_event('DO_CREDIT_NOTE_YES', 'ff_shipments', p_ff, jsonb_build_object('by', v_me, 'note', p_note, 'notes', n)); end if;
  return n;
end $$;
revoke all on function public.rks_do_credit_yes(uuid, text) from public, anon;
grant execute on function public.rks_do_credit_yes(uuid, text) to authenticated;

-- F23: "Not applicable" on the DO step is a release: an Admin only, and skip_ff_step always asks for the reason
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.ff_do_payment_guard()', $a$  if new.skipped then return new; end if;
  select code into v_code from public.lifecycle_steps where id = new.step_id;
  if v_code is distinct from 'imp_do_release_cha' then return new; end if;
$a$, $b$  select code into v_code from public.lifecycle_steps where id = new.step_id;
  if v_code is distinct from 'imp_do_release_cha' then return new; end if;
  if new.skipped then -- 3321
    if public._rks_tenant(new.tenant_id) and not public.is_admin() then raise exception 'Only an Admin can mark the DO release as not applicable.' using errcode = 'insufficient_privilege'; end if;
    return new;
  end if;
$b$],
    array['public.ff_do_payment_guard()', $a$The DO goes to the CHA once the booking is paid; an Admin can release it with a reason.$a$, $b$The DO goes to the CHA once the freight and local invoices are made and paid; an Admin can release it with a reason.$b$],
    array['public.override_release(uuid,uuid,text)', $a$  if (p_booking is null) = (p_ff is null) then$a$, $b$  if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id()) then -- 3321: one place to release
    raise exception 'Release the DO on the booking''s Lifecycle, step "DO release to CHA", with your reason.' using errcode = 'restrict_violation';
  end if;
  if (p_booking is null) = (p_ff is null) then$b$],
    array['public.tick_ff_step(uuid,uuid,date,text)', $a$      if st.name ilike '%invoice raised%' and not v_inv and$a$, $b$      -- 3321: on RKS the issued invoice has to be of this step's own kind (freight or local)
      if v_inv and public.is_rks_tenant(s.tenant_id) and public._cust_step_kind(st.code) is not null then
        v_inv := exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null
                           and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and public._cust_step_kind(st.code) = any (public._rks_invoice_kinds(i.id)));
      end if;
      if st.name ilike '%invoice raised%' and not v_inv and$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3321: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- the booking's Invoicing tab says the same as the Lifecycle (F78)
do $x$
declare d text; a text := $a$  if exists (select 1 from public.release_overrides o$a$; b text := $b$  if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id()) then -- 3321: one rule, the Lifecycle's; an Admin's release there ends it
    if public._ff_tick_date(p_ff, 'imp_do_release_cha') is not null or not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = public.auth_tenant_id() and f.booking_type = 'Import') then return null; end if;
    return nullif(public._rks_do_block_reason(p_ff), '');
  end if;
  if exists (select 1 from public.release_overrides o$b$;
begin
  d := pg_get_functiondef('public.release_blocked_reason(uuid,uuid)'::regprocedure);
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3321: release_blocked_reason is not as expected'; end if;
  execute replace(d, a, b);
end $x$;
