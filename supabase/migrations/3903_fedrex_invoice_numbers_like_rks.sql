-- A second run stops here and changes nothing; 3903_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3903 and signature = '(done)') then raise exception '3903 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3903 (Siddharth, 26 Dec: "make sure the invoicing system is the same" as RKS): Fedrex invoice numbers. Fedrex functions only; no RKS or Kinetic function or row is touched, no invoice is changed.
--  1. A draft carries its proforma number. The tax invoice number is given when the tax invoice is made, so an unpaid proforma never leaves a hole in the series.
--     A draft saved before with a tax number typed keeps that number.
--     One GSTIN bills for both CFS, so a tax invoice number is used once in the company, not once per CFS.
--  2. Issue takes the number and the date of the tax invoice. Called the old way (only the id) it does what it did.
--  3. The bank box on a printed invoice: whoever may see sales invoices gets the bank details it prints (as RKS, SQL 1278), nothing else of cfs_private.
insert into public._functions_before (migration, signature, body)
select 3903, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.cfs_save_invoice(jsonb,jsonb,jsonb)', 'public.cfs_issue_invoice(uuid)']) x on conflict do nothing;

do $f$
declare d text := pg_get_functiondef('public.cfs_save_invoice(jsonb,jsonb,jsonb)'::regprocedure); a text := $x$if coalesce(btrim(p_invoice->>'invoice_no'), '') = '' then raise exception 'Type the invoice number.'; end if;$x$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cfs_save_invoice is not the one of 2440 and 3902. Nothing was changed.'; end if;
  d := replace(d, a, $x$-- 3903: without a tax number the draft goes by its proforma number until it is issued
  if coalesce(btrim(p_invoice->>'invoice_no'), '') = '' then p_invoice := p_invoice || jsonb_build_object('invoice_no', btrim(coalesce(p_invoice->>'proforma_no', ''))); end if;
  if p_invoice->>'invoice_no' = '' then raise exception 'Type the proforma number.'; end if;
  if exists (select 1 from public.cfs_invoices i where i.tenant_id = t and i.partner_code = p_invoice->>'partner_code' and i.id is distinct from v_id and i.deleted_at is null
             and lower(btrim(i.proforma_no)) = lower(nullif(btrim(p_invoice->>'proforma_no'), ''))) then raise exception 'Proforma number % is already used.', btrim(p_invoice->>'proforma_no'); end if;$x$);
  execute d;
end $f$;

drop function public.cfs_issue_invoice(uuid);
create function public.cfs_issue_invoice(p_id uuid, p_no text default null, p_date date default null)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare t uuid := public.auth_tenant_id(); inv public.cfs_invoices; v_no text; v_date date; td date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  select * into inv from public.cfs_invoices where id = p_id and tenant_id = t and status = 'draft' and deleted_at is null for update;
  if not found then raise exception 'Only a draft can be issued.'; end if;
  if inv.total <> (select coalesce(sum(amount), 0) from public.cfs_invoice_lines where invoice_id = p_id) + inv.cgst + inv.sgst + inv.igst + inv.round_off then raise exception 'The lines no longer add up to the total. Save the draft again.'; end if;
  if coalesce(inv.paid_amount, 0) + 0.5 < inv.total then
    raise exception 'Mark the proforma paid first (UTR and payment advice). A tax invoice is made only once it is paid in full.' using errcode = 'check_violation';
  end if;
  v_no := coalesce(nullif(btrim(p_no), ''), inv.invoice_no); v_date := coalesce(p_date, inv.invoice_date);
  if inv.proforma_no is not null and lower(v_no) = lower(btrim(inv.proforma_no)) then raise exception 'Give the tax invoice its own number.'; end if;
  if v_date > td then raise exception 'The tax invoice date cannot be in the future.'; end if;
  if length(v_no) > 16 then raise exception 'GST allows at most 16 characters in a tax invoice number.'; end if;
  if exists (select 1 from public.cfs_invoices where tenant_id = t and id <> p_id and deleted_at is null and lower(btrim(invoice_no)) = lower(v_no)) then raise exception 'Invoice number % is already used.', v_no; end if;
  perform set_config('cfs.inv_issue', '1', true);
  update public.cfs_invoices set status = 'issued', invoice_no = v_no, invoice_date = v_date, due_date = due_date + (v_date - invoice_date) where id = p_id;
  perform set_config('cfs.inv_issue', '', true);
  if inv.job_order_id is not null then
    update public.cfs_job_orders set invoiced = true where id = inv.job_order_id;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (t, inv.job_order_id, 'invoiced', 'Invoice ' || v_no || ' issued', (select name from public.profiles where id = auth.uid()));
  end if;
end $function$;
revoke all on function public.cfs_issue_invoice(uuid, text, date) from public, anon; grant execute on function public.cfs_issue_invoice(uuid, text, date) to authenticated;
create or replace function public.cfs_print_bank() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when public.cfs_ok(public.auth_tenant_id(), 'cfs.invoices.view') or public.cfs_ok(public.auth_tenant_id(), 'cfs.invoices.use') then
    coalesce((select jsonb_object_agg(key, value) from public.cfs_private where tenant_id = public.auth_tenant_id() and key in ('bank_name', 'bank_account', 'bank_ifsc')), '{}'::jsonb) end;
$$;
revoke all on function public.cfs_print_bank() from public, anon; grant execute on function public.cfs_print_bank() to authenticated;
insert into public._functions_before (migration, signature, body) values (3903, '(done)', 'select 1');
notify pgrst, 'reload schema';
