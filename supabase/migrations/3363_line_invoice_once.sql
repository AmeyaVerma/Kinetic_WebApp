-- 3363: a line invoice stands on a booking once, and is read when it is uploaded on its Lifecycle step (F61).
--
-- Thirteen files uploaded on the Lifecycle on 24 Dec had no number or amount hours later, and six of them were second copies of invoices already
-- uploaded from Invoicing. Now the second copy is refused, whichever way it comes in, at RKS; the person who uploads a file may save what was read
-- from it; a second copy that is already there is marked and no longer counted (3360 leaves it out of cost, payables and the lists).
-- Nothing is removed here: the six copies wait for a person.
-- Needs 3360.

create function pg_temp.patch(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v text := pg_get_functiondef(p_fn::regprocedure); n int := (length(v) - length(replace(v, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '3363: % holds the text % times: %', p_fn, n, left(p_old, 80); end if;
  execute replace(v, p_old, p_new);
end $$;

create function public._purchase_refuse_copy(p_tenant uuid, p_ff uuid, p_booking uuid, p_file text, p_size bigint, p_vendor text, p_no text, p_except uuid) returns void language plpgsql stable security definer set search_path to 'public' as $$
declare x record;
begin
  if not public.is_rks_tenant(p_tenant) or coalesce(p_ff, p_booking) is null then return; end if;
  select d.file_name, d.vendor_invoice_no, d.uploaded_by_name, d.created_at into x from public.sales_purchase_docs d left join public.ff_doc_files f on f.id = d.source_file_id
   where d.tenant_id = p_tenant and d.removed_at is null and d.id is distinct from p_except and (p_ff is not null and d.ff_shipment_id = p_ff or p_ff is null and d.booking_id = p_booking)
     and public._purchase_same(p_no, p_file, p_size, p_vendor, d.vendor_invoice_no, d.file_name, f.size_bytes::bigint, d.vendor)
   order by d.created_at limit 1;
  if found then
    raise exception 'This line invoice is already on the booking: %, uploaded by % on %. It was not added again.%', coalesce(x.vendor_invoice_no, x.file_name), x.uploaded_by_name, to_char(x.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY'),
      case when public._purchase_tight(p_no) is null or x.vendor_invoice_no is null then ' If it is a different invoice, rename the file and upload it again.' else '' end using errcode = 'unique_violation';
  end if;
end $$;

create function public.tg_purchase_doc_once() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  -- line_invoice_add has looked already, with the invoice number, which is put on the row only afterwards
  if nullif(current_setting('app.purchase_looked', true), '') is not distinct from new.path then return new; end if;
  perform public._purchase_refuse_copy(new.tenant_id, new.ff_shipment_id, new.booking_id, new.file_name, (select f.size_bytes from public.ff_doc_files f where f.id = new.source_file_id)::bigint, new.vendor, new.vendor_invoice_no, new.id);
  return new;
end $$;
create trigger purchase_doc_once before insert on public.sales_purchase_docs for each row when (new.removed_at is null) execute function public.tg_purchase_doc_once();

-- Invoicing gives the number after the row is made, so it is looked at first
select pg_temp.patch('public.line_invoice_add(uuid,text,text,text,bigint,text,text,text,uuid)', '  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = v_slot;', '  perform public._purchase_refuse_copy(v_t, p_ff, null, p_file_name, p_size, coalesce(nullif(trim(coalesce(p_vendor, '''')), ''''), s.line_name), p_vendor_no, null), set_config(''app.purchase_looked'', p_path, true); -- 3363
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = v_slot;');

-- whoever uploaded a file on the Lifecycle may save what was read from it, once and as not checked, also without the Invoicing rights
select pg_temp.patch('public.purchase_doc_details_set(uuid,jsonb,boolean)', '(public._purchase_doc_may_add() and d.uploaded_by = auth.uid())', '(public._purchase_doc_may_add() and d.uploaded_by = auth.uid()) or (not p_checked and d.source_file_id is not null and d.uploaded_by = auth.uid() and public.is_rks_tenant(d.tenant_id))');

create function public.line_invoice_of_file(p_path text) returns uuid language sql stable security definer set search_path to 'public' as $$
  select d.id from public.sales_purchase_docs d where auth.uid() is not null and d.tenant_id = public.auth_tenant_id() and d.path = p_path and d.removed_at is null and (d.uploaded_by = auth.uid() or public._purchase_doc_may_open()) $$;

-- the list marks a second copy
select pg_temp.patch('public.purchase_docs_list(uuid,uuid,uuid,boolean)', '      ''id'', d.id, ''kind'', d.kind,', '      ''id'', d.id, ''same_as'', (select coalesce(o.vendor_invoice_no, o.file_name) from cp join public.sales_purchase_docs o on o.id = cp.same_as where cp.doc_id = d.id), ''kind'', d.kind,');
select pg_temp.patch('public.purchase_docs_list(uuid,uuid,uuid,boolean)', '(select jsonb_agg(x.j order by x.created_at desc) from (select d.created_at,', '(with cp as materialized (select c.* from public._purchase_copies(v_t) c where public.is_rks_tenant(v_t)) select jsonb_agg(x.j order by x.created_at desc) from (select d.created_at,');
-- a second copy is not a line invoice still to be billed
select pg_temp.patch('public.sales_yet_to_make()', '     where d.tenant_id = public.auth_tenant_id() and d.removed_at is null and d.confirmed_at is not null', '     where d.tenant_id = public.auth_tenant_id() and d.removed_at is null and d.confirmed_at is not null
       and not (public.is_rks_tenant(d.tenant_id) and d.id in (select c.doc_id from public._purchase_copies(d.tenant_id) c)) -- 3363');

revoke all on function public._purchase_refuse_copy(uuid,uuid,uuid,text,bigint,text,text,uuid) from public, anon, authenticated; grant execute on function public._purchase_refuse_copy(uuid,uuid,uuid,text,bigint,text,text,uuid) to service_role;
revoke all on function public.tg_purchase_doc_once() from public, anon, authenticated;
revoke all on function public.line_invoice_of_file(text) from public, anon; grant execute on function public.line_invoice_of_file(text) to authenticated, service_role;
