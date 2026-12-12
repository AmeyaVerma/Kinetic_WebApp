-- 0811 (M6 item 130): Reuse gives a clean booking, and no Kinetic booking can be made under RKS.
--
-- Reuse keeps the booking's number and row (the point of Reuse: the number is used again), and from 0811 the reused booking
-- carries nothing of its old use:
--   * ticks: already unticked by the reuse (kept in the reuse snapshot), unchanged;
--   * documents: every live file of the old use is moved to "Previous use" (marked deleted with the reason "Booking reused",
--     linked to the reuse in prev_use_id). Document checklists, steps and the portal stop counting them; the files stay in
--     storage and are listed, with download, under Previous use through rks_previous_use_docs();
--   * invoices: draft, cancelled, void or rejected invoices of the old use are moved to the bin with the reason
--     "Booking reused" (issued invoices, Zoho pushes and BLs already block a reuse). Tax Invoice rows are never deleted
--     (the app's rule), so a cancelled Tax Invoice stays on the booking;
--   * HBL drafts waiting on the customer portal are taken back;
--   * open to-dos on the booking are cancelled;
--   * mails: job-order mails sent before the reuse no longer count as "sent" for the new use (job_order_status); the
--     screens list them under Previous use only.
-- The clean-up runs in a trigger on ff_reuse_history, so it happens for a direct Admin reuse and for an approved request alike.
--
-- Kinetic guard:
--   * booking_reuse_blockers refuses a booking whose number or HBL is a Kinetic one (KL...), so Reuse is never offered for it;
--   * a new booking filed under RKS must get an RKS number, and nobody with RKS open can file a booking under another company.
-- Safe to re-run.

alter table public.ff_doc_files add column if not exists prev_use_id uuid;
create index if not exists ff_doc_files_prev_use on public.ff_doc_files (prev_use_id) where prev_use_id is not null;

-- 1. The clean-up after a reuse.
create or replace function public.tg_m6_reuse_clean()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  perform set_config('app.key_change', '1', true);
  perform set_config('app.ff_flag', '1', true);
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.ff_doc_files
     set deleted_at = now(), deleted_by = new.approved_by, deleted_by_name = 'Booking reused',
         delete_reason = 'Booking reused: kept under Previous use', prev_use_id = new.id
   where ff_shipment_id = new.ff_shipment_id and tenant_id = new.tenant_id and deleted_at is null;
  update public.ff_hbl_draft_reviews set withdrawn_at = now(), withdrawn_by_name = 'Booking reused'
   where ff_shipment_id = new.ff_shipment_id and tenant_id = new.tenant_id and withdrawn_at is null and decided_at is null;
  update public.invoices set deleted_at = now(), deleted_by = coalesce(new.approved_by_name, 'Admin'), delete_reason = 'Booking reused'
   where ff_shipment_id = new.ff_shipment_id and tenant_id = new.tenant_id and deleted_at is null
     and locked_at is null and zoho_invoice_id is null and zoho_pushed_at is null
     and coalesce(doc_kind, '') <> 'Tax Invoice' and coalesce(status, 'Draft') in ('Draft', 'Cancelled', 'Void', 'Rejected');
  update public.work_items set status = 'Cancelled', done_at = now()
   where ff_shipment_id = new.ff_shipment_id and tenant_id = new.tenant_id and status = 'Open';
  perform set_config('app.erp_invoice_fn', '', true);
  perform set_config('app.ff_flag', '', true);
  perform set_config('app.key_change', '', true);
  return new;
end $$;

drop trigger if exists zz_m6_reuse_clean on public.ff_reuse_history;
create trigger zz_m6_reuse_clean after insert on public.ff_reuse_history
  for each row execute function public.tg_m6_reuse_clean();

-- 2. Previous use: the old documents (names, slot, when, who, and the storage path for download), staff with Documents access.
create or replace function public.rks_previous_use_docs(p_ff uuid)
 returns table (id uuid, prev_use_id uuid, slot text, version int, file_name text, uploaded_at timestamptz, uploaded_by_name text, storage_path text)
 language sql stable security definer set search_path to 'public'
as $$
  select d.id, d.prev_use_id, d.slot, d.version, d.file_name, d.uploaded_at, d.uploaded_by_name, d.storage_path
    from public.ff_doc_files d
   where d.ff_shipment_id = p_ff and d.tenant_id = public.auth_tenant_id() and d.prev_use_id is not null
     and public.acc_gate('rb.documents.view', public.can_read_ff())
   order by d.uploaded_at desc;
$$;
revoke all on function public.rks_previous_use_docs(uuid) from public, anon;
grant execute on function public.rks_previous_use_docs(uuid) to authenticated;

-- 3. Kinetic numbers.
create or replace function public.rks_is_kinetic_no(p text)
 returns boolean language sql immutable set search_path to 'public'
as $$ select coalesce(upper(btrim(p)) ~ '^KL[A-Z]{0,5}[0-9]{6,}$', false) $$;

create or replace function public._m6_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'M6 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

do $$
begin
  if pg_get_functiondef('public.booking_reuse_blockers(uuid)'::regprocedure) !~ 'm6 kinetic' then
    perform public._m6_patch('public.booking_reuse_blockers(uuid)'::regprocedure,
      $o$if s.closed_at is not null then r := r || array['The booking is closed.']; end if;$o$,
      $n$if s.closed_at is not null then r := r || array['The booking is closed.']; end if;
  -- m6 kinetic: a Kinetic booking is never reused (or re-created) under RKS
  if public.rks_is_kinetic_no(s.ref) or public.rks_is_kinetic_no(s.hbl_no) or upper(coalesce(s.hbl_no, '')) like 'KLMTD%' then
    r := r || array['This is a Kinetic booking number. A Kinetic booking cannot be reused under RKS.'];
  end if;$n$);
  end if;
  if pg_get_functiondef('public.job_order_status(uuid)'::regprocedure) !~ 'm6 reuse' then
    perform public._m6_patch('public.job_order_status(uuid)'::regprocedure,
      $o$select * into m from public.ff_mails where ff_shipment_id = p_ff and kind = 'job_order' order by sent_at desc limit 1;$o$,
      $n$select * into m from public.ff_mails where ff_shipment_id = p_ff and kind = 'job_order'
     and (s.reused_at is null or sent_at >= s.reused_at) /* m6 reuse: mails of the old use do not count */ order by sent_at desc limit 1;$n$);
  end if;
end $$;

drop function public._m6_patch(regprocedure, text, text);

-- 4. New bookings under RKS get an RKS number, and RKS users cannot file bookings under another company.
create or replace function public.tg_m6_rks_no_kinetic()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare v_open uuid := public.auth_tenant_id();
begin
  if auth.uid() is not null and v_open is not null and public.is_rks_tenant(v_open) and new.tenant_id is distinct from v_open then
    raise exception 'RKS is open, so this booking cannot be filed under another company.' using errcode = 'restrict_violation';
  end if;
  if new.parent_id is null and public.is_rks_tenant(new.tenant_id) and public.rks_is_kinetic_no(new.ref) then
    raise exception 'A Kinetic booking number (%) cannot be created under RKS.', new.ref using errcode = 'restrict_violation';
  end if;
  return new;
end $$;

drop trigger if exists zz_m6_rks_no_kinetic on public.ff_shipments;
create trigger zz_m6_rks_no_kinetic before insert on public.ff_shipments
  for each row execute function public.tg_m6_rks_no_kinetic();
