-- 0296 Z5 Bank matching queue (Zoho spec 7.1). The ONLY phase that writes a payment into Zoho.
--  * The edge function READS the unmatched bank lines (credits) Zoho holds and hands them to zoho_ingest_bank_lines, which proposes ERP invoices for each.
--  * Proposals are only proposals. A person with the Zoho tick (or an Admin) approves ONE match, then presses a separate "Write to Zoho" button for it.
--  * Before writing, the edge function asks Zoho again: the bank line must still be unmatched and the invoice must be issued (not Draft/Void) with enough balance. Else nothing is written.
--  * After Zoho accepts, the ERP records the receipt through record_receipt (same rules as typing it). Nothing is written to Zoho without the click.
begin;

create table if not exists public.zoho_bank_lines (
  tenant_id uuid not null references public.tenants(id),
  zoho_txn_id text not null,
  account_id text, account_name text, txn_date date, amount numeric not null, currency text,
  description text, reference text, payee text,
  status text not null default 'Unmatched' check (status in ('Unmatched','Matched','Gone')),
  fetched_at timestamptz not null default now(),
  primary key (tenant_id, zoho_txn_id)
);
create table if not exists public.zoho_bank_matches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  zoho_txn_id text not null,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount numeric not null, score int not null default 0, reason text,
  status text not null default 'Proposed' check (status in ('Proposed','Approved','Rejected','Writing','Written','Recorded','Failed')),
  created_at timestamptz not null default now(), decided_by text, decided_at timestamptz,
  attempt_at timestamptz, written_at timestamptz, zoho_payment_id text, receipt_id uuid, error text,
  unique (tenant_id, zoho_txn_id, invoice_id),
  foreign key (tenant_id, zoho_txn_id) references public.zoho_bank_lines(tenant_id, zoho_txn_id) on delete cascade
);
alter table public.zoho_bank_lines enable row level security;
alter table public.zoho_bank_matches enable row level security;
create policy read_zoho_bank_lines on public.zoho_bank_lines for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance'))));
create policy read_zoho_bank_matches on public.zoho_bank_matches for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance'))));

-- ===== ingest (service role only): lines in, proposals out =====
create or replace function public.zoho_ingest_bank_lines(p_tenant uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare r jsonb; v_ids text[] := '{}'; n int := 0; n_prop int := 0; l public.zoho_bank_lines%rowtype; i record; v_score int; v_reason text; v_txt text;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    insert into public.zoho_bank_lines (tenant_id, zoho_txn_id, account_id, account_name, txn_date, amount, currency, description, reference, payee, status, fetched_at)
    values (p_tenant, r ->> 'txn_id', r ->> 'account_id', r ->> 'account_name', nullif(r ->> 'date', '')::date, (r ->> 'amount')::numeric, r ->> 'currency', r ->> 'description', r ->> 'reference', r ->> 'payee', 'Unmatched', now())
    on conflict (tenant_id, zoho_txn_id) do update set account_id = excluded.account_id, account_name = excluded.account_name, txn_date = excluded.txn_date, amount = excluded.amount,
      currency = excluded.currency, description = excluded.description, reference = excluded.reference, payee = excluded.payee, status = 'Unmatched', fetched_at = now();
    v_ids := array_append(v_ids, r ->> 'txn_id'); n := n + 1;
  end loop;
  -- a line Zoho no longer lists as unmatched has been matched (or removed) there: stop proposing it
  update public.zoho_bank_lines set status = 'Gone' where tenant_id = p_tenant and status = 'Unmatched' and not (zoho_txn_id = any(v_ids));
  update public.zoho_bank_matches m set status = 'Rejected', decided_by = 'auto', decided_at = now(), error = 'Matched or removed in Zoho meanwhile'
   where m.tenant_id = p_tenant and m.status in ('Proposed', 'Approved') and exists (select 1 from public.zoho_bank_lines b where b.tenant_id = m.tenant_id and b.zoho_txn_id = m.zoho_txn_id and b.status = 'Gone');

  for l in select * from public.zoho_bank_lines where tenant_id = p_tenant and status = 'Unmatched' and amount > 0 loop
    v_txt := lower(coalesce(l.description, '') || ' ' || coalesce(l.reference, '') || ' ' || coalesce(l.payee, ''));
    for i in select inv.id, inv.invoice_no, inv.party_id, public._invoice_balance(inv.id) as bal, coalesce(pa.display_name, pa.legal_name) as pname
               from public.invoices inv left join public.parties pa on pa.id = inv.party_id
              where inv.tenant_id = p_tenant and inv.type = 'AR' and inv.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(inv.currency, 'INR') = 'INR'
                and inv.zoho_invoice_id is not null and coalesce(inv.zoho_status, '') not in ('Draft', 'Void') and coalesce(inv.status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid')
                and public._invoice_balance(inv.id) > 0.005 loop
      v_score := 0; v_reason := '';
      if i.invoice_no is not null and position(lower(i.invoice_no) in v_txt) > 0 then v_score := v_score + 60; v_reason := v_reason || 'invoice number in the bank text; '; end if;
      if abs(i.bal - l.amount) < 0.01 then v_score := v_score + 30; v_reason := v_reason || 'amount equals the balance; '; end if;
      if i.pname is not null and length(split_part(i.pname, ' ', 1)) >= 4 and position(lower(split_part(i.pname, ' ', 1)) in v_txt) > 0 then v_score := v_score + 10; v_reason := v_reason || 'customer name in the bank text; '; end if;
      if v_score >= 30 and l.amount <= i.bal + 0.005 then
        insert into public.zoho_bank_matches (tenant_id, zoho_txn_id, invoice_id, amount, score, reason) values (p_tenant, l.zoho_txn_id, i.id, l.amount, v_score, nullif(trim(trailing '; ' from v_reason), ''))
        on conflict (tenant_id, zoho_txn_id, invoice_id) do update set score = excluded.score, reason = excluded.reason where public.zoho_bank_matches.status = 'Proposed';
        if found then n_prop := n_prop + 1; end if;
      end if;
    end loop;
  end loop;
  return jsonb_build_object('lines', n, 'proposals', n_prop);
end $function$;
revoke all on function public.zoho_ingest_bank_lines(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.zoho_ingest_bank_lines(uuid, jsonb) to service_role;

-- ===== the queue (screen) =====
create or replace function public.zoho_bank_queue() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('txn_id', b.zoho_txn_id, 'date', b.txn_date, 'amount', b.amount, 'account', b.account_name, 'description', b.description, 'reference', b.reference, 'payee', b.payee,
      'matches', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'invoice_id', m.invoice_id, 'invoice_no', inv.invoice_no, 'customer', coalesce(pa.display_name, pa.legal_name), 'balance', public._invoice_balance(inv.id),
                                  'score', m.score, 'reason', m.reason, 'status', m.status, 'error', m.error) order by m.score desc)
                          from public.zoho_bank_matches m join public.invoices inv on inv.id = m.invoice_id left join public.parties pa on pa.id = inv.party_id
                         where m.tenant_id = b.tenant_id and m.zoho_txn_id = b.zoho_txn_id and m.status <> 'Rejected'), '[]'::jsonb)) order by b.txn_date desc)
    from public.zoho_bank_lines b where b.tenant_id = public.auth_tenant_id() and (b.status = 'Unmatched' or exists (select 1 from public.zoho_bank_matches x where x.tenant_id = b.tenant_id and x.zoho_txn_id = b.zoho_txn_id and x.status in ('Writing', 'Written', 'Failed')))), '[]'::jsonb);
end $function$;

-- Approve exactly one proposal per bank line; the others for that line are dropped.
create or replace function public.decide_bank_match(p_match uuid, p_approve boolean) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare m public.zoho_bank_matches%rowtype; v_me text;
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can decide a bank match.' using errcode = 'insufficient_privilege'; end if;
  select * into m from public.zoho_bank_matches where id = p_match and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That match does not exist.' using errcode = 'no_data_found'; end if;
  if m.status not in ('Proposed', 'Approved', 'Failed') then raise exception 'That match is already %.', lower(m.status) using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_approve then
    if m.amount > public._invoice_balance(m.invoice_id) + 0.005 then raise exception 'The invoice balance is now lower than this bank line.' using errcode = 'restrict_violation'; end if;
    update public.zoho_bank_matches set status = 'Rejected', decided_by = coalesce(v_me, 'user'), decided_at = now() where tenant_id = m.tenant_id and zoho_txn_id = m.zoho_txn_id and id <> m.id and status in ('Proposed', 'Approved', 'Failed');
    update public.zoho_bank_matches set status = 'Approved', decided_by = coalesce(v_me, 'user'), decided_at = now(), error = null where id = m.id;
  else
    update public.zoho_bank_matches set status = 'Rejected', decided_by = coalesce(v_me, 'user'), decided_at = now() where id = m.id;
  end if;
end $function$;

-- A manual match for a line the ERP found no proposal for: the person picks the invoice.
create or replace function public.propose_bank_match(p_txn text, p_invoice uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $function$
declare b public.zoho_bank_lines%rowtype; i public.invoices%rowtype; v_id uuid;
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can match a bank line.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.zoho_bank_lines where tenant_id = public.auth_tenant_id() and zoho_txn_id = p_txn and status = 'Unmatched';
  if not found then raise exception 'That bank line is not waiting for a match.' using errcode = 'no_data_found'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = b.tenant_id;
  if not found or i.zoho_invoice_id is null or coalesce(i.zoho_status, '') in ('Draft', 'Void') or coalesce(i.currency, 'INR') <> 'INR' then raise exception 'Pick an INR invoice that is issued in Zoho.' using errcode = 'restrict_violation'; end if;
  if b.amount > public._invoice_balance(i.id) + 0.005 then raise exception 'The bank amount is more than the invoice balance.' using errcode = 'restrict_violation'; end if;
  insert into public.zoho_bank_matches (tenant_id, zoho_txn_id, invoice_id, amount, score, reason) values (b.tenant_id, b.zoho_txn_id, i.id, b.amount, 0, 'picked by hand')
  on conflict (tenant_id, zoho_txn_id, invoice_id) do update set status = 'Proposed', reason = 'picked by hand', error = null returning id into v_id;
  return v_id;
end $function$;

-- ===== the write, in two steps =====
-- Step 1 (as the signed-in user): may this approved match be written now? Marks it Writing so a double click or a second person cannot write it twice.
create or replace function public.zoho_begin_bank_write(p_match uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare m public.zoho_bank_matches%rowtype; b public.zoho_bank_lines%rowtype; i public.invoices%rowtype;
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can write a payment to Zoho.' using errcode = 'insufficient_privilege'; end if;
  select * into m from public.zoho_bank_matches where id = p_match and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That match does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Writing' and m.attempt_at > now() - interval '10 minutes' then raise exception 'This payment is being written to Zoho right now.' using errcode = 'restrict_violation'; end if;
  if m.status not in ('Approved', 'Failed', 'Writing') then raise exception 'Approve the match first (it is %).', lower(m.status) using errcode = 'restrict_violation'; end if;
  select * into b from public.zoho_bank_lines where tenant_id = m.tenant_id and zoho_txn_id = m.zoho_txn_id;
  if not found or b.status <> 'Unmatched' then raise exception 'Zoho no longer shows this bank line as unmatched.' using errcode = 'restrict_violation'; end if;
  select * into i from public.invoices where id = m.invoice_id;
  if i.zoho_invoice_id is null or coalesce(i.zoho_status, '') in ('Draft', 'Void') then raise exception 'The invoice is not issued in Zoho.' using errcode = 'restrict_violation'; end if;
  if m.amount > public._invoice_balance(i.id) + 0.005 then raise exception 'The invoice balance is lower than the bank line.' using errcode = 'restrict_violation'; end if;
  update public.zoho_bank_matches set status = 'Writing', attempt_at = now(), error = null where id = m.id;
  return jsonb_build_object('txn_id', b.zoho_txn_id, 'account_id', b.account_id, 'date', b.txn_date, 'amount', m.amount, 'reference', coalesce(nullif(trim(b.reference), ''), nullif(trim(b.description), '')),
    'zoho_invoice_id', i.zoho_invoice_id, 'invoice_no', i.invoice_no);
end $function$;

-- Step 2 (edge function, service role): what Zoho said.
create or replace function public.record_bank_write(p_match uuid, p_payment_id text, p_error text default null) returns void
language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  if p_error is not null then
    update public.zoho_bank_matches set status = 'Failed', error = left(p_error, 500) where id = p_match and status = 'Writing';
  else
    update public.zoho_bank_matches set status = 'Written', written_at = now(), zoho_payment_id = p_payment_id, error = null where id = p_match and status = 'Writing';
    update public.zoho_bank_lines b set status = 'Matched' from public.zoho_bank_matches m where m.id = p_match and b.tenant_id = m.tenant_id and b.zoho_txn_id = m.zoho_txn_id;
  end if;
end $function$;

-- Step 3 (as the user, once Zoho accepted): the ERP receipt. Safe to press again: it records once.
create or replace function public.finish_bank_match(p_match uuid, p_reference text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare m public.zoho_bank_matches%rowtype; b public.zoho_bank_lines%rowtype; v_res jsonb; v_ref text;
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can record this.' using errcode = 'insufficient_privilege'; end if;
  select * into m from public.zoho_bank_matches where id = p_match and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That match does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Recorded' then return jsonb_build_object('receipt', m.receipt_id, 'already', true); end if;
  if m.status <> 'Written' then raise exception 'Only a match already written to Zoho is recorded here (this one is %).', lower(m.status) using errcode = 'restrict_violation'; end if;
  select * into b from public.zoho_bank_lines where tenant_id = m.tenant_id and zoho_txn_id = m.zoho_txn_id;
  v_ref := coalesce(nullif(trim(p_reference), ''), nullif(trim(b.reference), ''), nullif(trim(b.description), ''));
  v_res := public.record_receipt(m.invoice_id, coalesce(b.txn_date, current_date), m.amount, 'Bank transfer', v_ref, 0, null, null, null, 'From the bank line matched in Zoho');
  update public.zoho_bank_matches set status = 'Recorded', receipt_id = (v_res ->> 'receipt')::uuid where id = m.id;
  -- the same payment must not come back as a "Zoho shows a payment" suggestion
  update public.zoho_payment_suggestions set status = 'Confirmed', decided_by = 'bank match', decided_at = now()
   where tenant_id = m.tenant_id and invoice_id = m.invoice_id and status = 'Pending' and abs(amount - m.amount) < 0.01;
  return v_res;
end $function$;

revoke all on function public.zoho_bank_queue() from public, anon;
revoke all on function public.decide_bank_match(uuid, boolean) from public, anon;
revoke all on function public.propose_bank_match(text, uuid) from public, anon;
revoke all on function public.zoho_begin_bank_write(uuid) from public, anon;
revoke all on function public.record_bank_write(uuid, text, text) from public, anon, authenticated;
revoke all on function public.finish_bank_match(uuid, text) from public, anon;
grant execute on function public.zoho_bank_queue() to authenticated;
grant execute on function public.decide_bank_match(uuid, boolean) to authenticated;
grant execute on function public.propose_bank_match(text, uuid) to authenticated;
grant execute on function public.zoho_begin_bank_write(uuid) to authenticated;
grant execute on function public.record_bank_write(uuid, text, text) to service_role;
grant execute on function public.finish_bank_match(uuid, text) to authenticated;

commit;
