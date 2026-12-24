-- 3303 (F7, F58). Linking an invoice to Zoho leaves a Paid invoice Paid (it used to become "Zoho synced", so its receipt could not be made), and voiding a
-- payment always clears Paid, whatever the status had become. When Zoho already has an invoice with the same number, customer and amount, made there by hand,
-- the ERP links to it instead of trying to create it again (zoho_link_existing, asked before every send). The reason a send was refused is kept for everyone
-- who may send, not only admins.

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.record_zoho_push(uuid,text,text,text,text)', $a$status = 'Zoho synced', zoho_synced_at$a$, $b$status = case when status = 'Paid' then 'Paid' else 'Zoho synced' end, zoho_synced_at$b$],
    array['public.void_receipt(uuid,text)', $a$set paid_at = null, status = 'Approved', paid_amount$a$, $b$set paid_at = null, status = case when status = 'Zoho synced' or zoho_invoice_id is not null then 'Zoho synced' else 'Approved' end, paid_amount$b$],
    array['public.void_receipt(uuid,text)', $a$and status = 'Paid' and doc_kind = 'Tax Invoice' and exists$a$, $b$and (status = 'Paid' or (paid_at is not null and coalesce(status, '') not in ('Cancelled', 'Void'))) and doc_kind in ('Tax Invoice', 'Debit Note') and exists$b$],
    array['public.zoho_note_failure(uuid,text)', $a$if public.auth_role() not in ('admin', 'finance') then$a$, $b$if public.auth_role() not in ('admin', 'finance') and not public.acc_gate('acc.zoho.use', false) then$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3303: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- reads the ERP's copy of Zoho Books (10 minutes old at most). Null: Zoho has no invoice with this number, so it is sent as before.
create or replace function public.zoho_link_existing(p_id uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; d public.zoho_books_docs; v_me text; v_st text; v_inr numeric; v_other text;
begin
  if not public.acc_gate('acc.zoho.use', false) then raise exception 'Only Finance or an Admin can link to Zoho.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and deleted_at is null for update;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if i.zoho_invoice_id is not null or i.type <> 'AR' or i.doc_kind <> 'Tax Invoice' or i.locked_at is null or coalesce(trim(i.erp_ref), '') = '' then return null; end if;
  select * into d from public.zoho_books_docs z where z.tenant_id = i.tenant_id and z.kind = 'invoice' and z.removed_at is null and z.status <> 'void' and upper(trim(z.number)) = upper(trim(i.erp_ref))
   order by z.changed_at desc limit 1;
  if not found then return null; end if;
  select coalesce(x.erp_ref, x.invoice_no) into v_other from public.invoices x where x.tenant_id = i.tenant_id and x.zoho_invoice_id = d.zoho_id limit 1;
  if v_other is not null then raise exception 'Zoho has % already, but it is linked to %.', d.number, v_other using errcode = 'restrict_violation'; end if;
  v_inr := case when coalesce(nullif(d.currency, ''), 'INR') = coalesce(nullif(i.currency, ''), 'INR') then coalesce(i.grand_total, i.total_inr) else i.total_inr end;
  if abs(coalesce(d.total, 0) - coalesce(v_inr, 0)) > 1 then
    raise exception 'Zoho already has %, but for % %, not %. Correct it in Zoho first.', d.number, coalesce(nullif(d.currency, ''), 'INR'), to_char(d.total, 'FM99999999990.00'), to_char(v_inr, 'FM99999999990.00') using errcode = 'restrict_violation';
  end if;
  if not exists (select 1 from public.party_zoho_links l where l.tenant_id = i.tenant_id and l.party_id = i.party_id and l.zoho_contact_id = d.zoho_contact_id)
     and not public._payer_is(d.party_name, '', i.party_name) then
    raise exception 'Zoho already has %, but for another customer (%). Correct it in Zoho first.', d.number, d.party_name using errcode = 'restrict_violation';
  end if;
  v_st := case d.status when 'draft' then 'Draft' when 'paid' then 'Paid' when 'overdue' then 'Overdue' else 'Sent' end;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.zoho_fn', '1', true);
  update public.invoices set zoho_invoice_id = d.zoho_id, zoho_invoice_number = d.number, zoho_status = v_st, zoho_pushed_at = now(), zoho_pushed_by = coalesce(v_me, 'Finance'), zoho_last_read_at = now(),
         status = case when status = 'Paid' then 'Paid' else 'Zoho synced' end, zoho_synced_at = now(), zoho_last_error = null, zoho_last_error_at = null
   where id = i.id;
  perform set_config('app.zoho_fn', '', true);
  return jsonb_build_object('linked', true, 'number', d.number, 'status', v_st, 'message', 'Zoho already had ' || d.number || ' with the same amount, so it is linked. Nothing new was made there.');
end $$;
revoke all on function public.zoho_link_existing(uuid) from public, anon;
grant execute on function public.zoho_link_existing(uuid) to authenticated;
