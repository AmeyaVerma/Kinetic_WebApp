-- A second run stops here and changes nothing; 3665_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3665 and signature = '(done)') then raise exception '3665 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3665 Cash of Rs 2,00,000 or more is refused (D4). Switch: cash_limit; RKS and Kinetic. Fedrex unchanged.
-- Counted in rupees at the invoice's rate, voided payments left out: all cash on one invoice, and all cash of one customer on one day (his advances too), so it cannot be split.
-- Nobody can pass it, an Admin neither. "Other" with the word cash in it is refused, so cash is always written as cash. The same for an advance on a party's ledger and for a payment
-- on an agent's statement that says it was cash. An advance taken in cash and applied to an invoice counts as cash on that invoice. The limit is one value: kl_settings, key cash_limit_inr, for each company (no row: 2,00,000).
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

insert into public.kl_settings (tenant_id, key, value, note, updated_by)
select id, 'cash_limit_inr', '200000'::jsonb, 'Cash of this many rupees or more is refused (one invoice, or one customer on one day)', 'migration 3665' from public.tenants where company_kind in ('rks', 'kinetic') on conflict (tenant_id, key) do nothing;
create or replace function public._cash_limit(p_tenant uuid) returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce((select nullif(s.value #>> '{}', '')::numeric from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'cash_limit_inr' and jsonb_typeof(s.value) = 'number' and (s.value #>> '{}')::numeric > 0), 200000) $$;
create or replace function public._says_cash(variadic p text[]) returns boolean language sql immutable set search_path to 'public' as $$ select coalesce(array_to_string(p, ' ') ~* '\mcash\M', false) $$;

-- Null when the amount may be taken in cash; else what to tell the person. p_party / p_name: the customer (the same party, or the same name when the invoice has no party).
create or replace function public._cash_problem(p_tenant uuid, p_invoice uuid, p_party uuid, p_name text, p_inr numeric, p_on date, p_direction text default 'Received') returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare v_lim numeric := public._cash_limit(p_tenant); v_inv numeric := 0; v_day numeric := 0; m constant text := 'FM99,99,99,99,990'; v_say constant text := 'Take it by bank transfer, cheque or UPI.';
begin
  if not public.feature_on(p_tenant, 'cash_limit') or coalesce(p_inr, 0) <= 0 then return null; end if;
  if p_inr >= v_lim then return format('Cash of ₹%s or more cannot be taken. %s', public._inr_words(v_lim), v_say); end if;
  if p_direction = 'Received' then
    select coalesce(sum(r.amount * coalesce(nullif(i.fx_rate, 0), 1)), 0) into v_inv from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id where r.invoice_id = p_invoice and r.voided_at is null and r.mode = 'Cash';
    select v_inv + coalesce(sum(u.amount_inr), 0) into v_inv from public.party_advance_uses u join public.party_advances a on a.id = u.advance_id join public.invoice_receipts r on r.id = u.receipt_id where r.invoice_id = p_invoice and r.voided_at is null and a.mode = 'Cash';
    if v_inv + p_inr >= v_lim then return format('₹%s was already taken in cash on this invoice. With this it is ₹%s or more, which cannot be taken in cash. %s', public._inr_words(v_inv), public._inr_words(v_lim), v_say); end if;
    select coalesce(sum(r.amount * coalesce(nullif(i.fx_rate, 0), 1)), 0) into v_day from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
     where r.tenant_id = p_tenant and r.voided_at is null and r.mode = 'Cash' and r.received_on = p_on
       and (p_party is not null and i.party_id = p_party or public._bank_norm(p_name) <> '' and public._bank_norm(i.party_name) = public._bank_norm(p_name));
  end if;
  select v_day + coalesce(sum(a.amount_inr), 0) into v_day from public.party_advances a where a.tenant_id = p_tenant and a.voided_at is null and a.mode = 'Cash' and a.direction = p_direction and a.paid_on = p_on
     and (p_party is not null and a.party_id = p_party or public._bank_norm(p_name) <> '' and exists (select 1 from public.parties p where p.id = a.party_id and public._bank_norm(p_name) in (public._bank_norm(p.legal_name), public._bank_norm(p.display_name))));
  if v_day + p_inr >= v_lim then return format('₹%s in cash is already recorded for %s on %s. With this it is ₹%s or more in one day, which cannot be taken in cash. %s', public._inr_words(v_day), coalesce(nullif(btrim(p_name), ''), 'this party'), to_char(p_on, 'DD Mon YYYY'), public._inr_words(v_lim), v_say); end if;
  return null;
end $$;
-- 200000 as 2,00,000
create or replace function public._inr_words(p numeric) returns text language sql immutable set search_path to 'public' as $$
  select case when length(x.w) <= 3 then x.w else regexp_replace(left(x.w, length(x.w) - 3), '(\d)(?=(\d\d)+$)', '\1,', 'g') || ',' || right(x.w, 3) end || case when x.f <> '00' then '.' || x.f else '' end
    from (select trunc(abs(p))::text w, right(to_char(round(abs(p), 2), 'FM999999999990.00'), 2) f) x $$;
revoke all on function public._cash_limit(uuid), public._says_cash(text[]), public._cash_problem(uuid, uuid, uuid, text, numeric, date, text), public._inr_words(numeric) from public, anon, authenticated;

-- what the Paid panel says under the amount, before anything is saved
create or replace function public.cash_problem(p_invoice uuid, p_amount numeric, p_on date default null) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare i public.invoices%rowtype;
begin
  if not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then return null; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then return null; end if;
  return public._cash_problem(i.tenant_id, i.id, i.party_id, i.party_name, coalesce(p_amount, 0) * coalesce(nullif(i.fx_rate, 0), 1), coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date));
end $$;
revoke all on function public.cash_problem(uuid, numeric, date) from public, anon;
grant execute on function public.cash_problem(uuid, numeric, date) to authenticated;

select pg_temp.swaps(3665, 'public.check_receipt()',
  $a$v_need_adm boolean := false;$a$, $b$v_need_adm boolean := false; v_cash text;$b$,
  $a$  v_total := coalesce(i.grand_total, i.total_inr, 0);
$a$, $b$  v_total := coalesce(i.grand_total, i.total_inr, 0);
  if new.amount > 0 and public.feature_on(new.tenant_id, 'cash_limit') then -- 3665: no reason and no Admin passes it
    if new.mode = 'Other' and coalesce(current_setting('app.advance_apply', true), '') <> '1' and public._says_cash(new.reference, new.note) then
      raise exception 'This says cash. Choose Cash as the way it was paid.' using errcode = 'restrict_violation';
    end if;
    if new.mode = 'Cash' then
      perform pg_advisory_xact_lock(hashtext('cash:' || new.tenant_id::text || coalesce(i.party_id::text, public._bank_norm(i.party_name)) || new.received_on::text)); -- two people at the same moment
      v_cash := public._cash_problem(new.tenant_id, i.id, i.party_id, i.party_name, new.amount * coalesce(nullif(i.fx_rate, 0), 1), new.received_on);
      if v_cash is not null then raise exception '%', v_cash using errcode = 'restrict_violation'; end if;
    end if;
  end if;
$b$);
select pg_temp.swaps(3665, 'public.party_advance_add(uuid,text,date,text,numeric,numeric,text,text,text)',
  $a$v_id uuid; v_me text;$a$, $b$v_id uuid; v_me text; v_cash text;$b$,
  $a$  select name into v_me from public.profiles where id = auth.uid();
$a$, $b$  if public.feature_on(v_t, 'cash_limit') then -- 3665
    if p_mode = 'Other' and public._says_cash(p_reference, p_note) then raise exception 'This says cash. Choose Cash as the way it was paid.' using errcode = 'restrict_violation'; end if;
    if p_mode = 'Cash' then
      perform pg_advisory_xact_lock(hashtext('cash:' || v_t::text || p_party::text || p_on::text));
      v_cash := public._cash_problem(v_t, null, p_party, (select coalesce(display_name, legal_name) from public.parties where id = p_party), round(p_amount * v_fx, 2), p_on, p_direction);
      if v_cash is not null then raise exception '%', v_cash using errcode = 'restrict_violation'; end if;
    end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
$b$);
-- applying an advance writes a payment of the way "Other" with the advance's own reference on it: that is not cash hidden as something else, and cash of the advance counts on the invoice
select pg_temp.swaps(3665, 'public.party_advance_apply(uuid,uuid,numeric)',
  $a$    v_res := public.record_receipt(i.id, v_on, p_amount, 'Other', v_ref, 0, null, null, null, 'From the advance of ' || to_char(a.paid_on, 'DD Mon YYYY'));
$a$, $b$    if a.mode = 'Cash' and public.feature_on(a.tenant_id, 'cash_limit') then -- 3665
      perform 1 from public.invoices x where x.id = i.id for update;
      if (select coalesce(sum(r.amount * coalesce(nullif(i.fx_rate, 0), 1)), 0) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.mode = 'Cash')
         + (select coalesce(sum(u.amount_inr), 0) from public.party_advance_uses u join public.party_advances c on c.id = u.advance_id join public.invoice_receipts r on r.id = u.receipt_id where r.invoice_id = i.id and r.voided_at is null and c.mode = 'Cash')
         + v_inr >= public._cash_limit(a.tenant_id) then
        raise exception 'This advance was taken in cash. With it the cash on this invoice is ₹% or more, which cannot be taken in cash.', public._inr_words(public._cash_limit(a.tenant_id)) using errcode = 'restrict_violation';
      end if;
    end if;
    perform set_config('app.advance_apply', '1', true);
    v_res := public.record_receipt(i.id, v_on, p_amount, 'Other', v_ref, 0, null, null, null, 'From the advance of ' || to_char(a.paid_on, 'DD Mon YYYY'));
    perform set_config('app.advance_apply', '', true);
$b$);
-- an agent's statement is in dollars and has no way of payment: what is typed says whether it was cash
select pg_temp.swaps(3665, 'public.statement_add_payment(uuid,date,numeric,text,text)',
  $a$  insert into public.agent_statement_payments$a$, $b$  if public.feature_on(st.tenant_id, 'cash_limit') and public._says_cash(p_reference, p_note) and abs(coalesce(p_amount, 0)) * coalesce((select f.rate_inr from public.fx_rates f where f.tenant_id = st.tenant_id and f.currency = 'USD' and f.rate_date <= coalesce(p_paid_on, current_date) order by f.rate_date desc limit 1), 80) >= public._cash_limit(st.tenant_id) then -- 3665
    raise exception 'Cash of ₹% or more cannot be taken. Take it by bank transfer.', public._inr_words(public._cash_limit(st.tenant_id)) using errcode = 'restrict_violation';
  end if;
  insert into public.agent_statement_payments$b$);

insert into public._functions_before (migration, signature, body) values (3665, '(done)', 'select 1');
notify pgrst, 'reload schema';
