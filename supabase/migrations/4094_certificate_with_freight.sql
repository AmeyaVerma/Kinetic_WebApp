-- 4094 (kr/172, January change 45, settled by siddharth on 2 Jan 2027). RKS, freight forwarding.
-- A customer who gets a freight invoice on a booking pays the freight certificate charge on the local invoice of that booking, whether or not a certificate was made.
-- The freight invoice counts from the moment it is sent for approval, so a local invoice made beside it has the charge too. Asked for once: on the first local invoice of the booking, to the same customer.
-- Another local invoice, or one to somebody else, offers the line and is not held. The rule of 4064 (a certificate made has to be charged, RKS and Kinetic) stays. The amount is typed; closing is not held for this.
-- Invoices sent or issued already are not touched. After 4064 and 4093. Undo: 4094_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4094) then raise exception '4094 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4064) then raise exception 'Run 4064 first. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4093) then raise exception 'Run 4093 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4094: % has changed. Nothing was changed.', s; end if;
  insert into public._functions_before (migration, signature, body) values (4094, s, d);
  execute replace(d, a, b);
end $f$;

-- is this sales invoice issued, or sent for approval
create function public._cert_out(i public.invoices) returns boolean language sql stable security definer set search_path = '' as $f$
  select i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false)
     and (i.doc_kind = 'Tax Invoice' or i.doc_kind = 'Proforma' and (i.paid_at is not null or coalesce(public._rks_pf_hold(i.id, i.tenant_id), 'Waiting for approval') = 'Waiting for approval')) $f$;

-- the freight invoice to this customer that brings the charge, or null. `must`: the local invoice being made has to have it
create function public._cert_freight(p_ff uuid, p_party uuid, p_not uuid default null) returns jsonb language sql stable security definer set search_path = '' as $f$
  select jsonb_build_object('no', coalesce(i.erp_ref, i.invoice_no, i.proforma_no), 'must', i.party_id = p_party and not exists (
      select 1 from public.invoices o where o.ff_shipment_id = p_ff and o.id is distinct from p_not and public._cert_out(o) and coalesce(o.bill_type, public._invoice_bill_type(o.id)) = 'local'))
    from public.invoices i join public.tenants t on t.id = i.tenant_id and t.company_kind = 'rks'
   where p_ff is not null and i.ff_shipment_id = p_ff and i.id is distinct from p_not and public._cert_out(i) and coalesce(i.bill_type, public._invoice_bill_type(i.id)) = 'freight'
   order by coalesce(i.party_id = p_party, false) desc, i.doc_kind = 'Tax Invoice' desc, i.created_at limit 1 $f$;
revoke all on function public._cert_out(public.invoices), public._cert_freight(uuid, uuid, uuid) from public, anon, authenticated;

select pg_temp.swap('public.cert_charge_state(uuid,uuid,uuid,uuid)', '''last'', v_last);', '''last'', v_last, ''freight'', case when p_party is not null then public._cert_freight(p_ff, p_party, p_invoice) end); -- 4094');
select pg_temp.swap('public._cert_charge_check(uuid)', $a$Add the freight certificate charge to this invoice, with what this customer pays.' using errcode = 'restrict_violation'; end if;
end$a$, $b$Add the freight certificate charge to this invoice, with what this customer pays.' using errcode = 'restrict_violation'; end if;
  if coalesce(i.bill_type, public._invoice_bill_type(i.id)) = 'local' and coalesce((public._cert_freight(i.ff_shipment_id, i.party_id, i.id) ->> 'must')::boolean, false) and public._cert_charged(i.ff_shipment_id, null) is null then -- 4094
    raise exception 'This customer has the freight invoice of this booking, so the freight certificate charge has to be on this local invoice. Add it, with what this customer pays.' using errcode = 'restrict_violation'; end if;
end$b$);

insert into public._functions_before (migration, signature, body) values (4094, '(done)', 'select 1');
notify pgrst, 'reload schema';
