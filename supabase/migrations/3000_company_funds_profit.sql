/* Siddharth, 24 Dec: Funds and Profit on the Company report. Buy and sell are ocean freight only. Collect: profit = all sales invoices less all line invoices. Prepaid: RKS does not pay the
   freight, its profit is sell less buy. md_company_report() also gives freight terms, rates, invoice amounts without GST, the line's bills per booking and today's USD rate. */
create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.md_company_report()', '''size'', s.size_of_container,', '''size'', s.size_of_container, ''mbl_t'', s.mbl_freight_terms, ''hbl_t'', s.hbl_freight_terms,
       ''rates'', (select coalesce(jsonb_agg(jsonb_build_object(''t'', a.container_type, ''cur'', a.currency, ''buy'', nullif(a.buy_rate, 0), ''sell'', nullif(a.sell_rate, 0), ''line'', nullif(a.line_paid_rate, 0))), ''[]'') from public.ff_agent_rates a where a.ff_shipment_id = s.id),');
select pg_temp.swap('public.md_company_report()', '''inr'', i.total_inr,', '''inr'', i.total_inr, ''net'', round(i.total_inr * i.subtotal / nullif(coalesce(i.grand_total, i.total_inr), 0), 2),
       ''fr'', (select coalesce(sum(l.inr_amount), 0) from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* ''(ocean|sea) freight''), ''frg'', (select coalesce(sum(l.line_total), 0) from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* ''(ocean|sea) freight''),');
select pg_temp.swap('public.md_company_report()', '''inr'', round(z.total * coalesce(z.exchange_rate, 1)))', '''inr'', round(z.total * coalesce(z.exchange_rate, 1)), ''bal'', round(z.balance * coalesce(z.exchange_rate, 1)), ''net'', round(z.sub_total * coalesce(z.exchange_rate, 1), 2), ''txt'', z.match_text, ''date'', z.doc_date)');
select pg_temp.swap('public.md_company_report()', '''buys'', coalesce((select jsonb_agg(jsonb_build_object(''id'', d.id,', '''fx'', (select rate_inr from public.fx_rates where tenant_id = v_t and currency = ''USD'' order by rate_date desc limit 1),
   ''bkbills'', coalesce((select jsonb_agg(jsonb_build_object(''id'', z.zoho_id, ''ff'', z.ff_shipment_id, ''no'', z.number, ''status'', z.status, ''inr'', round(z.total * coalesce(z.exchange_rate, 1)), ''bal'', round(z.balance * coalesce(z.exchange_rate, 1)), ''net'', round(z.sub_total * coalesce(z.exchange_rate, 1), 2), ''txt'', z.match_text, ''date'', z.doc_date))
     from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = ''bill'' and z.removed_at is null and z.status not in (''void'', ''draft'') and z.ff_shipment_id is not null), ''[]''::jsonb),
   ''buys'', coalesce((select jsonb_agg(jsonb_build_object(''id'', d.id,');
