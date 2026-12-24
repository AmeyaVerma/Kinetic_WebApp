-- 3305 (F153). One button puts a payment already recorded here into Zoho too: the bank line, with every invoice it paid and the TDS on each. A person presses it,
-- once per bank line; nothing runs by itself. It replaces typing the receipt a second time in Zoho. The step that talks to Zoho is the zoho-invoice function,
-- action "payment_write": Zoho is asked again first, and if anything differs nothing is written.
-- Not tried against the real Zoho yet: do the first one on one invoice with someone watching.

create table if not exists public.zoho_payment_writes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  txn_id text not null,
  amount numeric not null,
  items jsonb not null,
  status text not null default 'Writing' check (status in ('Writing', 'Written', 'Failed')),
  zoho_payment_id text,
  error text,
  asked_by uuid default auth.uid(),
  asked_by_name text,
  asked_at timestamptz not null default now(),
  done_at timestamptz
);
create unique index if not exists zoho_payment_writes_once on public.zoho_payment_writes (tenant_id, txn_id) where status <> 'Failed';
alter table public.zoho_payment_writes enable row level security;
revoke all on public.zoho_payment_writes from anon, authenticated;

-- why this bank line cannot go to Zoho now; null when it can
create or replace function public._zoho_payment_stop(p_tenant uuid, p_txn text) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare t public.zoho_bank_txns; w public.zoho_payment_writes; v_no text;
begin
  select * into t from public.zoho_bank_txns where tenant_id = p_tenant and txn_id = p_txn and removed_at is null and direction = 'in';
  if not found then return 'The bank line is not in the feed any more.'; end if;
  select * into w from public.zoho_payment_writes where tenant_id = p_tenant and txn_id = p_txn and status <> 'Failed';
  if w.status = 'Written' then return 'Already put in Zoho.'; end if;
  if w.status = 'Writing' then return 'Being put in Zoho. If this stays, an admin looks in Zoho and clears it here.'; end if;
  if coalesce(t.status, '') <> 'uncategorized' then return 'Zoho already has this payment.'; end if;
  if exists (select 1 from public.bank_txn_links k where k.tenant_id = p_tenant and k.txn_id = p_txn and k.removed_at is null and k.kind <> 'receipt') then return 'Part of this payment is matched to a booking, not an invoice. Enter it in Zoho.'; end if;
  if public._bank_txn_left(p_tenant, p_txn) > 1 then return 'Match the rest of this payment to its invoices first.'; end if;
  select coalesce(i.erp_ref, i.invoice_no) into v_no from public.bank_txn_links k join public.invoices i on i.id = k.invoice_id
   where k.tenant_id = p_tenant and k.txn_id = p_txn and k.removed_at is null and (i.zoho_invoice_id is null or coalesce(i.zoho_status, 'Draft') in ('Draft', 'Void')) order by 1 limit 1;
  if v_no is not null then return v_no || ' is not issued in Zoho yet. Link it to Zoho first.'; end if;
  return null;
end $$;
revoke all on function public._zoho_payment_stop(uuid, text) from public, anon, authenticated;

create or replace function public.zoho_payment_state(p_invoice uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public._rks_tenant(v_t) or not public.acc_gate('acc.zoho.use', false) or not public.bank_match_can() then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('receipt_id', k.receipt_id,
      'stuck', exists (select 1 from public.zoho_payment_writes w where w.tenant_id = v_t and w.txn_id = k.txn_id and w.status = 'Writing' and w.asked_at < now() - interval '2 minutes'), 'stop', public._zoho_payment_stop(v_t, k.txn_id),
      'invoices', (select count(*) from public.bank_txn_links x where x.tenant_id = v_t and x.txn_id = k.txn_id and x.removed_at is null),
      'error', (select w.error from public.zoho_payment_writes w where w.tenant_id = v_t and w.txn_id = k.txn_id order by w.asked_at desc limit 1)))
    from public.bank_txn_links k where k.tenant_id = v_t and k.invoice_id = p_invoice and k.kind = 'receipt' and k.removed_at is null and k.receipt_id is not null), '[]'::jsonb);
end $$;

create or replace function public.zoho_payment_begin(p_receipt uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); t public.zoho_bank_txns; v_txn text; v_stop text; v_items jsonb; v_me text; v_id uuid;
begin
  if not public._rks_tenant(v_t) or not public.acc_gate('acc.zoho.use', false) or not public.bank_match_can() then raise exception 'Only people who link to Zoho can do this.' using errcode = 'insufficient_privilege'; end if;
  select k.txn_id into v_txn from public.bank_txn_links k where k.tenant_id = v_t and k.receipt_id = p_receipt and k.removed_at is null;
  if v_txn is null then raise exception 'This payment is not matched to a bank line. Enter it in Zoho.' using errcode = 'restrict_violation'; end if;
  select * into t from public.zoho_bank_txns where tenant_id = v_t and txn_id = v_txn for update;
  v_stop := public._zoho_payment_stop(v_t, v_txn);
  if v_stop is not null then raise exception '%', v_stop using errcode = 'restrict_violation'; end if;
  select jsonb_agg(jsonb_build_object('invoice_id', i.zoho_invoice_id, 'invoice_no', coalesce(i.erp_ref, i.invoice_no), 'amount', k.amount, 'tds', coalesce(r.tds_amount, 0)) order by i.invoice_no)
    into v_items from public.bank_txn_links k join public.invoices i on i.id = k.invoice_id join public.invoice_receipts r on r.id = k.receipt_id
   where k.tenant_id = v_t and k.txn_id = v_txn and k.removed_at is null;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.zoho_payment_writes (tenant_id, txn_id, amount, items, asked_by_name) values (v_t, v_txn, t.amount, v_items, coalesce(v_me, 'Finance')) returning id into v_id;
  return jsonb_build_object('id', v_id, 'txn_id', v_txn, 'date', t.date, 'amount', t.amount, 'reference', t.reference, 'items', v_items);
end $$;

create or replace function public.zoho_payment_done(p_id uuid, p_payment_id text, p_error text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  update public.zoho_payment_writes set status = case when p_error is null then 'Written' else 'Failed' end, zoho_payment_id = p_payment_id, error = left(p_error, 500), done_at = now()
   where id = p_id and status = 'Writing';
end $$;
-- Zoho did not answer, so it is not known whether the payment is there. An admin looks in Zoho and says so; without this the button would stay stuck for good.
create or replace function public.zoho_payment_clear(p_receipt uuid, p_in_zoho boolean) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_me text; n int;
begin
  if not public._rks_tenant(v_t) or not public.is_admin() then raise exception 'Only an admin can clear this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.zoho_payment_writes w set status = case when p_in_zoho then 'Written' else 'Failed' end, done_at = now(),
         error = case when p_in_zoho then 'Zoho did not answer; ' || coalesce(v_me, 'an admin') || ' found it in Zoho.' else 'Zoho did not answer; ' || coalesce(v_me, 'an admin') || ' looked and it is not in Zoho.' end
    from public.bank_txn_links k
   where k.tenant_id = v_t and k.receipt_id = p_receipt and k.removed_at is null and w.tenant_id = v_t and w.txn_id = k.txn_id and w.status = 'Writing' and w.asked_at < now() - interval '2 minutes';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'There is nothing to clear, or it was sent less than two minutes ago.' using errcode = 'restrict_violation'; end if;
end $$;
revoke all on function public.zoho_payment_state(uuid), public.zoho_payment_begin(uuid), public.zoho_payment_clear(uuid, boolean), public.zoho_payment_done(uuid, text, text) from public, anon, authenticated;
grant execute on function public.zoho_payment_state(uuid), public.zoho_payment_begin(uuid), public.zoho_payment_clear(uuid, boolean) to authenticated;
grant execute on function public.zoho_payment_done(uuid, text, text) to service_role;
