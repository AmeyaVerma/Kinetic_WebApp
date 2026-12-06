-- 0225: fix/rks-u-perf. NOT APPLIED: waits for Ameya's yes.
--  * rks_alerts() no longer lists test bookings (it fed ZZTEST-FF-1 and the RKSF... test refs into the bell). Same body as 0215 plus the test filters.
--  * The per-invoice balance helpers are marked expensive (cost 1000) so the planner checks the cheap filters first and calls them for far fewer invoices.
--  * One index for the unpaid-invoice branch.
alter function public._invoice_balance(uuid) cost 1000;
alter function public._invoice_settled(uuid) cost 1000;
create index if not exists invoices_unpaid_due_idx on public.invoices (tenant_id, due_date) where deleted_at is null and doc_kind = 'Tax Invoice' and not is_test;

create or replace function public.rks_alerts() returns table (kind text, severity text, title text, body text, link text, ref_key text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_admin boolean; v_fin boolean; v_ops boolean;
begin
  if v_ten is null or auth.uid() is null or not public.is_rks_tenant(v_ten) then return; end if;
  v_admin := v_role = 'admin'; v_fin := v_role in ('admin','finance'); v_ops := v_role in ('admin','ops','documentation','sales','management');
  return query
  with raw as (
    -- free days ending: from the free-day tracker (discharge date plus free days), not yet returned, ending in the next 2 days
    select 'free_days_ending'::text k, 'amber'::text s, 'Free days ending on ' || d.ref t,
           'Free days end ' || to_char(d.free_ends_on, 'DD Mon YYYY') b, '/freight/' || d.ff_id l, 'fd-' || d.ff_id k2
      from (select distinct on (x.ff_id) x.* from public._detention_rows(v_ten, false) x order by x.ff_id) d
     where v_ops and not exists (select 1 from public.ff_shipments t where t.id = d.ff_id and coalesce(t.is_test, false)) and d.returned_on is null and d.days_left between 0 and 2
    union all
    -- ETA changed in the last 3 days (from the audit trail)
    select 'eta_changed', 'amber', 'ETA changed on ' || f.ref,
           'Was ' || coalesce(to_char((a.old_data ->> 'eta')::timestamptz, 'DD Mon'), '-') || ', now ' || coalesce(to_char((a.new_data ->> 'eta')::timestamptz, 'DD Mon'), '-'), '/freight/' || f.id, 'eta-' || a.id
      from public.audit_log a join public.ff_shipments f on f.id = a.record_id
     where v_ops and a.tenant_id = v_ten and a.table_name = 'ff_shipments' and a.action = 'UPDATE' and a.changed_at > now() - interval '3 days'
       and f.deleted_at is null and not coalesce(f.is_test, false) and (a.old_data ->> 'eta') is distinct from (a.new_data ->> 'eta') and (a.old_data ->> 'eta') is not null
    union all
    -- lifecycle step not updated for 7 days
    select 'lifecycle_stale', 'amber', f.ref || ' has not moved for 7 days', 'Last step ' || coalesce(f.lc_last_step, 'none') || ' on ' || coalesce(to_char(f.lc_last_at, 'DD Mon'), 'a long time ago'), '/freight/' || f.id, 'lc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
       and coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
    union all
    -- invoice unpaid: due date, +7, +15, +30 days, to Finance then Admin
    select 'invoice_unpaid', case when current_date - i.due_date >= 15 then 'red' else 'amber' end,
           coalesce(i.erp_ref, i.invoice_no) || ' unpaid, ' || (current_date - i.due_date) || ' days past due',
           coalesce(i.party_name, '') || ' · ' || i.currency || ' ' || public._invoice_balance(i.id)::text,
           '/accounts', 'inv-' || i.id || '-' || (case when current_date - i.due_date >= 30 then 30 when current_date - i.due_date >= 15 then 15 when current_date - i.due_date >= 7 then 7 else 0 end)
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and public._invoice_balance(i.id) > 0.005 and coalesce(i.status, '') <> 'Cancelled'
       and i.due_date is not null and i.due_date < current_date and not coalesce(i.is_test, false) and i.created_at::date < current_date
    union all
    -- approval waiting (immediately, then every day it is still waiting)
    select 'approval_waiting', case when current_date - a.requested_at::date >= 3 then 'red' else 'amber' end, 'Approval waiting: ' || coalesce(a.summary, a.entity_type),
           'Asked by ' || a.requested_by || ', waiting ' || (current_date - a.requested_at::date) || ' day(s)', '/approvals', 'ap-' || a.id || '-' || current_date
      from public.approvals a
     where public.is_approver() and a.tenant_id = v_ten and a.status = 'Pending' and coalesce(a.requested_by_user, '00000000-0000-0000-0000-000000000000'::uuid) <> auth.uid()
    union all
    -- a document the next step needs: hazardous cargo with no MSDS
    select 'document_missing', 'amber', 'MSDS missing on ' || f.ref, 'Hazardous cargo cannot move to the next step without it', '/freight/' || f.id, 'doc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and coalesce(f.hazmat_status, '') not in ('', 'None', 'Not hazardous', 'No') and f.msds_path is null
    union all
    -- a failed Zoho push
    select 'zoho_failed', 'red', 'Zoho push failed for ' || coalesce(i.erp_ref, i.invoice_no), coalesce(i.zoho_exception_reason, 'Tried ' || i.zoho_push_attempts || ' time(s)'), '/accounts', 'zoho-' || i.id
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and coalesce(i.zoho_push_attempts, 0) > 0 and i.zoho_pushed_at is null and i.zoho_invoice_id is null and coalesce(i.zoho_exception_reason, '') = ''
    union all
    -- quotes about to expire (digest content)
    select 'quote_expiring', 'amber', 'Quote ' || q.quote_no || ' expires ' || to_char(q.valid_until, 'DD Mon'), coalesce(q.customer_name, ''), '/freight/quotations', 'q-' || q.id
      from public.quotations q
     where v_ops and q.tenant_id = v_ten and q.valid_until between current_date and current_date + 3 and coalesce(q.status, '') in ('Draft', 'Sent', 'Open')
  )
  select r.k, r.s, r.t, r.b, r.l, r.k2 from raw r
   where v_admin and public.notify_critical(r.k)   -- Admin alerts cannot be switched off
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false);
end $$;
revoke all on function public.rks_alerts() from public, anon;
grant execute on function public.rks_alerts() to authenticated;
