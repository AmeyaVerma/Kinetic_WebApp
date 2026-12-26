-- undo 3542: the RKS debit note as before; the tables and columns stay (nothing is deleted)
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
CREATE OR REPLACE FUNCTION public.rks_soa_raise_rebate_invoice(p_month uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public._rks_soa_admin(); m public.soa_months%rowtype; v_d date := (now() at time zone 'Asia/Kolkata')::date; v_miss text[]; v_amt numeric; v_rate numeric; v_n int; v_no text; v_id uuid; v_lines jsonb; a record;
begin
  select * into m from public.soa_months where id = p_month and tenant_id = v_t for update;
  if not found then raise exception 'That SOA does not exist.' using errcode = 'no_data_found'; end if;
  if m.status not in ('Finalised', 'Completed') or m.sheet_snapshot is null then raise exception 'Approve the SOA first. The debit note is made from the approved figures.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.soa_rebate_invoices i where i.month_id = m.id and i.status = 'Raised') then raise exception 'The debit note for this month is already raised.' using errcode = 'restrict_violation'; end if;
  v_amt := coalesce((m.sheet_snapshot -> 'totals' ->> 'to_invoice')::numeric, 0);
  if v_amt <= 0 then raise exception 'There is no rebate to invoice in this month.' using errcode = 'restrict_violation'; end if;
  v_miss := public._rks_soa_missing(v_t, m.agent_id, v_d);
  if cardinality(v_miss) > 0 then raise exception 'The debit note cannot be made yet. %', array_to_string(v_miss, ' ') using errcode = 'restrict_violation'; end if;
  select f.rate_inr into v_rate from public.fx_rates f where f.tenant_id = v_t and f.currency = 'USD' and f.rate_date = v_d and f.rate_inr > 0 limit 1;
  select coalesce(nullif(trim(x.legal_name), ''), nullif(trim(p.legal_name), ''), x.name) as name, coalesce(nullif(trim(x.country), ''), nullif(trim(p.country), '')) as country,
         coalesce(nullif(trim(concat_ws(', ', nullif(trim(x.address), ''), nullif(trim(x.city), ''))), ''), nullif(trim(p.address_raw), ''), nullif(trim(concat_ws(', ', nullif(trim(p.address_line), ''), nullif(trim(p.city), ''))), '')) as address
    into a from public.agents x left join public.parties p on p.id = x.party_id where x.id = m.agent_id;
  select jsonb_agg(l.j order by l.o, l.k) into v_lines from (
    select 1 as o, r ->> 'ref' as k, jsonb_build_object('what', 'Rebate', 'ref', r ->> 'ref', 'bl', coalesce(r ->> 'hbl', r ->> 'mbl'), 'mix', r ->> 'mix', 'amount', (r ->> 'to_invoice')::numeric) as j
      from jsonb_array_elements(m.sheet_snapshot -> 'rows') r where (r ->> 'to_invoice')::numeric > 0
    union all
    select 2, c ->> 'what', jsonb_build_object('what', c ->> 'what', 'ref', c ->> 'ref', 'amount', (c ->> 'amount')::numeric) from jsonb_array_elements(m.sheet_snapshot -> 'charges') c) l;
  v_n := public.next_document_number('rks_rebate', public.fy_code());
  v_no := 'RB' || public.fy_code() || '-' || lpad(v_n::text, 4, '0');   -- its own series, so no gap shows in the debit notes staff can see
  insert into public.soa_rebate_invoices (tenant_id, agent_id, month_id, invoice_no, invoice_date, bill_to_name, bill_to_address, bill_to_country, lut_number, amount, fx_rate, amount_inr, amount_in_words, lines, created_by_name)
  values (v_t, m.agent_id, m.id, v_no, v_d, a.name, a.address, a.country, (select trim(c.lut_number) from public.company_settings c where c.tenant_id = v_t), v_amt, v_rate, round(v_amt * v_rate, 2),
          public.amount_in_words(v_amt, 'USD'), v_lines, (select p.name from public.profiles p where p.id = auth.uid())) returning id into v_id;
  return jsonb_build_object('id', v_id, 'invoice_no', v_no, 'amount', v_amt);
end $function$
;
CREATE OR REPLACE FUNCTION public._rks_soa_missing(p_tenant uuid, p_agent uuid, p_date date)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m text[] := '{}'; v_c text; v_n text;
begin
  select a.name, coalesce(nullif(trim(a.country), ''), nullif(trim(p.country), '')) into v_n, v_c from public.agents a left join public.parties p on p.id = a.party_id where a.id = p_agent;
  if v_c is null then m := m || ('The country of ' || coalesce(v_n, 'the agent') || ' is blank. Fill it on the agent''s page.');
  elsif v_c ~* '^(india|in|ind)$' then m := m || (coalesce(v_n, 'The agent') || ' is in India. An invoice inside India needs GST; make it from Invoicing after asking your CA.'); end if;
  if not exists (select 1 from public.company_settings c where c.tenant_id = p_tenant and nullif(trim(c.lut_number), '') is not null) then
    m := m || 'The LUT number is blank. Fill it in Company settings.'::text; end if;
  if not exists (select 1 from public.fx_rates f where f.tenant_id = p_tenant and f.currency = 'USD' and f.rate_date = p_date and f.rate_inr > 0) then
    m := m || ('There is no USD rate for ' || to_char(p_date, 'DD/MM/YYYY') || '. Enter it from the $ button at the top.'); end if;
  return m;
end $function$
;
drop function if exists public.kl_agent_note_state(uuid);
drop function if exists public.kl_agent_note_raise(uuid);
drop function if exists public.kl_agent_note_cancel(uuid, text);
drop function if exists public._kl_note_missing(uuid);
drop function if exists public.agent_papers_company_set(jsonb);
drop function if exists public.agent_papers_company();
drop function if exists public._agent_papers_may();
drop function if exists public._agent_papers_issuer();
drop function if exists public._agent_papers_missing(public.agent_papers_company);
drop policy if exists "kl agent notes admin read" on public.kl_agent_notes;
revoke all on public.kl_agent_notes from authenticated;
drop trigger if exists kl_agent_notes_audit on public.kl_agent_notes;
drop trigger if exists agent_papers_company_audit on public.agent_papers_company;
delete from public._functions_before where migration = 3542 and signature = '(done)';
