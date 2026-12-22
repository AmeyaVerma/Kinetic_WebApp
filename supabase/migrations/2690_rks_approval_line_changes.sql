-- 2690 (Siddharth, 22 Dec 2026): adding, removing or changing an item on an invoice that is waiting for approval, or approved and not
-- final yet, sends it back for approval, however the line was written. Until now only a save of the invoice itself (save_invoice) did that;
-- a line written straight to invoice_lines left the request open. Checked at commit, so a save that rewrites every line unchanged keeps it.

create or replace function public._rks_appr_recheck(p_invoice uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a record;
begin
  if exists (select 1 from public.invoices where id = p_invoice and (locked_at is not null or deleted_at is not null)) then return; end if;
  for a in select x.id, x.tenant_id, x.sent_by, x.sent_ref, x.doc_kind from public.rks_invoice_approvals x
            where x.invoice_id = p_invoice and x.status in ('Waiting', 'Approved') and x.finalised_at is null
              and x.fingerprint is distinct from public._rks_appr_fingerprint(p_invoice)
            for update
  loop
    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    perform public._rks_appr_clear(a.id);
    if a.sent_by is not null and a.sent_by is distinct from auth.uid() then
      perform public.notify_user(a.tenant_id, a.sent_by, 'request_decided', a.doc_kind || ' ' || coalesce(a.sent_ref, '') || ' was changed after you sent it',
        'Send it for approval again. It starts from the first approver.', '/invoice-approvals?open=' || a.id);
    end if;
  end loop;
end $$;

create or replace function public.tg_rks_invoice_approval_line_changed() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public._rks_appr_recheck(coalesce(new.invoice_id, old.invoice_id));
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then perform public._rks_appr_recheck(old.invoice_id); end if;
  return null;
end $$;

drop trigger if exists zz_rks_invoice_approval_line_changed on public.invoice_lines;
create constraint trigger zz_rks_invoice_approval_line_changed after insert or update or delete on public.invoice_lines
  deferrable initially deferred for each row execute function public.tg_rks_invoice_approval_line_changed();

revoke execute on function public._rks_appr_recheck(uuid) from public, anon, authenticated;
