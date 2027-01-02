-- 0309  KP4: Kinetic freight-forwarding invoicing follows the RKS rules (Siddharth's tax question answered A, 10 Dec: same as RKS).
-- (1) allocate_invoice_number: Kinetic numbers reset each financial year like RKS (counter key = FY code instead of 'ALL'), with Kinetic's own prefix (KLINV, KLPF, KLCN, KLDN).
--     The FY 2627 counter for KLINV starts at 5, where the old single counter stands, so numbers continue and never repeat. Change it later with: update public.document_sequences set last_value = <n> where series = 'KLINV' and fy_code = '2627' and tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
-- (2) guard_cn_cap, guard_note_issue, _cn_assert (credit-note cap, note reason and Admin approval): apply to Kinetic freight-forwarding invoices; an NVOCC booking's notes keep Kinetic's own rules.
-- Not touched: Zoho (waits for Kinetic's own Zoho connection), NVOCC invoice rules.

create or replace function public.allocate_invoice_number(p_series text) returns table(seq integer, invoice_no text)
language plpgsql security definer set search_path to 'public' as $$
declare v_fy text := public.fy_code(); v_key text; v_seq integer;
begin
  if public.auth_tenant_id() is null then raise exception 'no company in session'; end if;
  if p_series is null or length(trim(p_series)) = 0 then raise exception 'an invoice series is required'; end if;
  v_key := case when public.ff_rules_tenant(public.auth_tenant_id()) then v_fy else 'ALL' end;
  v_seq := public.next_document_number(p_series, v_key);
  seq := v_seq; invoice_no := upper(trim(p_series)) || v_fy || lpad(v_seq::text, 6, '0'); return next;
end $$;

insert into public.document_sequences (tenant_id, series, fy_code, last_value)
select '346b813c-572d-487a-ba55-e800f04753fd', 'KLINV', public.fy_code(), s.last_value
  from public.document_sequences s where s.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and s.series = 'KLINV' and s.fy_code = 'ALL'
on conflict (tenant_id, series, fy_code) do update set last_value = greatest(public.document_sequences.last_value, excluded.last_value);

do $$
declare f text; d text; d2 text;
begin
  foreach f in array array['guard_cn_cap','guard_note_issue','_cn_assert'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if d is null then raise exception 'missing function %', f; end if;
    d2 := replace(d, 'public.is_rks_tenant(new.tenant_id)', '(public.is_rks_tenant(new.tenant_id) or (public.ff_rules_tenant(new.tenant_id) and new.booking_id is null))');
    d2 := replace(d2, 'public.is_rks_tenant(n.tenant_id)', '(public.is_rks_tenant(n.tenant_id) or (public.ff_rules_tenant(n.tenant_id) and n.booking_id is null))');
    if d2 = d then raise exception 'unexpected function %', f; end if;
    execute d2;
  end loop;
end $$;
