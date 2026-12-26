-- A second run stops here and changes nothing; 3660_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3660 and signature = '(done)') then raise exception '3660 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3660 Line and vendor invoices at Kinetic (D1: F61, F83). Switch: purchase_once. RKS answers do not change; Fedrex neither.
-- 1. The same invoice cannot be added twice to one booking, freight and NVOCC: by its number, its file name, or because it is the very same file.
--    A bill that is already split over several bookings (kl_port_invoices) cannot come in again on one booking.
-- 2. An NVOCC invoice says what it is for. NAMES OF THE NVOCC COST TYPES, in sales_purchase_docs.kind for a row with booking_id:
--        'slot'      slot or ocean space bought from the operator
--        'terminal'  terminal handling and other terminal charges
--        'haulage'   road or rail haulage
--        'depot'     depot: lift on, lift off, storage of empties
--        'repair'    repair, washing and cleaning
--        'other'     anything else
--    The profit rule reads this column. Several slot, haulage or other bills may stand on one booking. 'freight' and 'local' stay the types of freight jobs.
-- 3. An invoice added on a sales invoice gets its type on NVOCC too (freight jobs: 3312), and the type can be corrected by whoever may change its details.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

alter table public.sales_purchase_docs drop constraint sales_purchase_docs_kind_check;
alter table public.sales_purchase_docs add constraint sales_purchase_docs_kind_check check (kind in ('freight', 'local', 'other') or (kind in ('slot', 'terminal', 'haulage', 'depot', 'repair') and ff_shipment_id is null));
comment on column public.sales_purchase_docs.kind is 'Freight job: freight, local, other. NVOCC booking: slot, terminal, haulage, depot, repair, other (3660). The profit rule reads it.';

create or replace function public._nv_cost_type(p_kind text) returns boolean language sql immutable set search_path to 'public' as $$ select coalesce(p_kind in ('slot', 'terminal', 'haulage', 'depot', 'repair', 'other'), false) $$;
create or replace function public._nv_cost_word(p_kind text) returns text language sql immutable set search_path to 'public' as $$
  select case p_kind when 'slot' then 'Slot invoice' when 'terminal' then 'Terminal invoice' when 'haulage' then 'Haulage invoice' when 'depot' then 'Depot invoice' when 'repair' then 'Repair invoice' end $$;
revoke all on function public._nv_cost_type(text), public._nv_cost_word(text) from public, anon, authenticated;

-- ---------- 1. no second copy
select pg_temp.swap(3660, 'public._purchase_refuse_copy(uuid,uuid,uuid,text,bigint,text,text,uuid)', $a$if not public.is_rks_tenant(p_tenant) or$a$, $b$if not public.feature_on(p_tenant, 'purchase_once') or$b$);
select pg_temp.swap(3660, 'public._purchase_copies(uuid)', $a$where public.is_rks_tenant(p_tenant) and$a$, $b$where public.feature_on(p_tenant, 'purchase_once') and$b$);
select pg_temp.swap(3660, 'public.purchase_docs_list(uuid,uuid,uuid,boolean)', $a$c where public.is_rks_tenant(v_t))$a$, $b$c where public.feature_on(v_t, 'purchase_once'))$b$);
select pg_temp.swap(3660, 'public.sales_yet_to_make()', $a$not (public.is_rks_tenant(d.tenant_id) and d.id in$a$, $b$not (public.feature_on(d.tenant_id, 'purchase_once') and d.id in$b$);
select pg_temp.swap(3660, 'public.sales_yet_to_make()', $a$'other', count(*) filter (where d.kind = 'other')$a$, $b$'other', count(*) filter (where d.kind not in ('freight', 'local'))$b$);

-- the very same file, or a bill that is split over several bookings already
create or replace function public._purchase_refuse_same_file(p_tenant uuid, p_ff uuid, p_booking uuid, p_path text, p_vendor text, p_no text, p_except uuid) returns void
language plpgsql stable security definer set search_path to 'public' as $$
declare x record; v_tag text; v_size text;
begin
  if not public._kl_feature(p_tenant, 'purchase_once') or coalesce(p_ff, p_booking) is null then return; end if;
  select nullif(btrim(o.metadata ->> 'eTag', '" '), ''), o.metadata ->> 'size' into v_tag, v_size from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path;
  if v_tag is not null then
    select d.vendor_invoice_no, d.file_name, d.uploaded_by_name, d.created_at into x from public.sales_purchase_docs d join storage.objects o on o.bucket_id = 'ff-doc-files' and o.name = d.path
     where d.tenant_id = p_tenant and d.removed_at is null and d.id is distinct from p_except and (p_ff is not null and d.ff_shipment_id = p_ff or p_ff is null and d.booking_id = p_booking)
       and btrim(o.metadata ->> 'eTag', '" ') = v_tag and o.metadata ->> 'size' is not distinct from v_size order by d.created_at limit 1;
    if found then
      raise exception 'This file is already on the booking: %, uploaded by % on %. It was not added again.', coalesce(x.vendor_invoice_no, x.file_name), x.uploaded_by_name, to_char(x.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') using errcode = 'unique_violation';
    end if;
  end if;
  select i.invoice_no, i.created_by_name, i.created_at into x from public.kl_port_invoices i
   where i.tenant_id = p_tenant and i.removed_at is null and length(public._purchase_tight(p_no)) >= 3 and public._purchase_tight(i.invoice_no) = public._purchase_tight(p_no)
     and (nullif(trim(coalesce(p_vendor, '')), '') is null or left(public._purchase_tight(i.vendor), 6) = left(public._purchase_tight(p_vendor), 6)) limit 1;
  if found then
    raise exception '% is already split over its bookings, saved by % on %. It was not added again.', x.invoice_no, coalesce(x.created_by_name, 'somebody'), to_char(x.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') using errcode = 'unique_violation';
  end if;
end $$;
revoke all on function public._purchase_refuse_same_file(uuid, uuid, uuid, text, text, text, uuid) from public, anon, authenticated;
select pg_temp.swap(3660, 'public.tg_purchase_doc_once()', $a$begin
  -- line_invoice_add$a$, $b$begin
  perform public._purchase_refuse_same_file(new.tenant_id, new.ff_shipment_id, new.booking_id, new.path, new.vendor, new.vendor_invoice_no, new.id); -- 3660, never at RKS
  -- line_invoice_add$b$);
-- the number typed or read afterwards can turn out to be one that is on the booking already
create or replace function public.tg_purchase_doc_no_once() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.removed_at is null and public._kl_feature(new.tenant_id, 'purchase_once') and public._purchase_tight(new.vendor_invoice_no) is distinct from public._purchase_tight(old.vendor_invoice_no) and public._purchase_tight(new.vendor_invoice_no) is not null
     and current_setting('app.purchase_looked', true) is distinct from new.path then
    perform public._purchase_refuse_copy(new.tenant_id, new.ff_shipment_id, new.booking_id, new.file_name, null, new.vendor, new.vendor_invoice_no, new.id);
  end if;
  return new;
end $$;
revoke all on function public.tg_purchase_doc_no_once() from public, anon, authenticated;
drop trigger if exists purchase_doc_no_once on public.sales_purchase_docs;
create trigger purchase_doc_no_once before update of vendor_invoice_no on public.sales_purchase_docs for each row when (new.vendor_invoice_no is distinct from old.vendor_invoice_no) execute function public.tg_purchase_doc_no_once();

-- ---------- 2. the type of an NVOCC invoice
select pg_temp.swap(3660, 'public.kl_line_invoice_add(uuid,text,text,text,text,text,uuid)', $a$  if p_kind not in ('freight', 'local') then raise exception 'Choose line freight or line local.' using errcode = 'restrict_violation'; end if;$a$,
$b$  if public.feature_on(public.auth_tenant_id(), 'purchase_once') then
    if not public._nv_cost_type(p_kind) then raise exception 'Choose what the invoice is for: slot, terminal, haulage, depot, repair or other.' using errcode = 'restrict_violation'; end if;
  elsif coalesce(p_kind, '') not in ('freight', 'local') then raise exception 'Choose line freight or line local.' using errcode = 'restrict_violation'; end if;$b$);
-- a haulier is not the booking's line: the line's name stands in only for the line's own bills
select pg_temp.swap(3660, 'public.kl_line_invoice_add(uuid,text,text,text,text,text,uuid)', $a$nullif(trim(v_line), '')), p_vendor_no);$a$, $b$case when p_kind in ('freight', 'local', 'slot') then nullif(trim(v_line), '') end), p_vendor_no);$b$);

select pg_temp.swap(3660, 'public.ff_invoice_step_add(jsonb)', $a$    if v_bk is not null and v_party = 'line' and v_buy in ('freight', 'local') then$a$,
$b$    if v_bk is not null and public._nv_cost_type(v_buy) and public.feature_on(v_ten, 'purchase_once') then -- 3660
      v_doc := public.kl_line_invoice_add(v_bk, v_buy, v_path, p ->> 'file_name', v_from, p ->> 'vendor_no'); v_title := coalesce(v_title, public._nv_cost_word(v_buy));
    elsif v_bk is not null and v_party = 'line' and v_buy in ('freight', 'local') then$b$);
select pg_temp.swap(3660, 'public.kl_invoice_steps_list(uuid)', $a$case d.kind when 'freight' then 'Line freight invoice' when 'local' then 'Line local invoice' end$a$, $b$case d.kind when 'freight' then 'Line freight invoice' when 'local' then 'Line local invoice' else public._nv_cost_word(d.kind) end$b$);
select pg_temp.swap(3660, 'public.kl_invoice_steps_list(uuid)', $a$case when d.kind <> 'other' then 'the line' else 'a vendor' end$a$, $b$case when d.kind in ('freight', 'local', 'slot') then 'the line' else 'a vendor' end$b$);

-- ---------- 3. the type of one that came in with a sales invoice, or a corrected type
create or replace function public._purchase_nv_kind(p_doc uuid, p_kind text) returns text language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and booking_id is not null and removed_at is null for update;
  if not found or not public.feature_on(d.tenant_id, 'purchase_once') then return null; end if;
  if not public._nv_cost_type(p_kind) then raise exception 'Choose what the invoice is for: slot, terminal, haulage, depot, repair or other.' using errcode = 'restrict_violation'; end if;
  update public.sales_purchase_docs set kind = p_kind where id = d.id and kind is distinct from p_kind;
  return format('Kept as %s.', lower(coalesce(public._nv_cost_word(p_kind), 'other vendor invoice')));
end $$;
revoke all on function public._purchase_nv_kind(uuid, text) from public, anon, authenticated;
select pg_temp.swap(3660, 'public.purchase_doc_set_kind(uuid,text)', $a$
begin
  if not$a$, $b$
declare v_nv text;
begin
  if not$b$);
select pg_temp.swap(3660, 'public.purchase_doc_set_kind(uuid,text)', $a$  perform public._purchase_doc_to_step(p_doc, p_kind);$a$, $b$  v_nv := public._purchase_nv_kind(p_doc, p_kind); -- 3660: an NVOCC booking has no Lifecycle step for it
  if v_nv is not null then return v_nv; end if;
  perform public._purchase_doc_to_step(p_doc, p_kind);$b$);

insert into public._functions_before (migration, signature, body) values (3660, '(done)', 'select 1');
notify pgrst, 'reload schema';
