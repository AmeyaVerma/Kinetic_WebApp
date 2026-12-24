-- 3306 (F69). An invoice settled with a round-off of up to one rupee (3302) is settled everywhere: the Company report, the customer ledger and the customer's own
-- statement added payments up themselves and would have gone on showing those paise as owed. On the customer's statement the round-off is its own line.

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.md_company_report()', $a$coalesce(sum(r.amount + coalesce(r.tds_amount, 0)), 0) got$a$, $b$coalesce(sum(r.amount + coalesce(r.tds_amount, 0) + coalesce(r.round_off, 0)), 0) got$b$],
    array['public.party_ledger(uuid)', $a$select r.id, r.invoice_id, r.received_on, r.amount, r.tds_amount, r.reference,$a$, $b$select r.id, r.invoice_id, r.received_on, r.amount, r.tds_amount, r.round_off, r.reference,$b$],
    array['public.party_ledger(uuid)', $a$inv.booking, inv.currency, rc.amount + rc.tds_amount,$a$, $b$inv.booking, inv.currency, rc.amount + rc.tds_amount + rc.round_off,$b$],
    array['public.party_ledger(uuid)', $a$round((rc.amount + rc.tds_amount) * case$a$, $b$round((rc.amount + rc.tds_amount + rc.round_off) * case$b$],
    array['public.rks_portal_statement(date,date)', $a$select r.received_on, r.amount, r.tds_amount, inv.ref inv_ref,$a$, $b$select r.received_on, r.amount, r.tds_amount, r.round_off, inv.ref inv_ref,$b$],
    array['public.rks_portal_statement(date,date)', $a$      from rc where coalesce(rc.tds_amount, 0) <> 0
$a$, $b$      from rc where coalesce(rc.tds_amount, 0) <> 0
    union all
    select rc.received_on, 'Round-off', 'Round-off on ' || rc.inv_ref, rc.booking, rc.inv_cur, rc.round_off, 0, round(rc.round_off * rc.k, 2), 3
      from rc where rc.round_off <> 0
$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3306: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
