-- Undo 2802: Payables Admin only again at RKS, all fin.% Kinetic money keys again, and Sudarshan's 2802 ticks off.
update public.access_items set admin_only = true where key = 'acc.payables.view' and company_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
create or replace function public.kl_money_key(p_key text)
 returns boolean language sql immutable as $function$
  select p_key like 'soa.%' or p_key like 'agents.agreement%' or p_key like 'rb.rates%' or p_key like 'rep.gp%' or p_key like 'rep.profit%'
      or p_key like 'fin.%' or p_key like 'acc.fx_rate%' or p_key = 'home.fx_rate.use' or p_key like 'cust.credit_limit%'
      or p_key like 'rb.on_soa_chip%' or p_key like 'home.cards.money%' or p_key like '%.sales_owner%'
$function$;
delete from public.access_grants where user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8'
  and ((key = 'acc.payables.view') or (tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and key like 'fin.%'));
