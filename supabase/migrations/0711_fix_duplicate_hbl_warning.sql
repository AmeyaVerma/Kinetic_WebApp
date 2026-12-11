-- 0711: fixes the "same HBL on two bookings" warning added in 0681. Two ordinary bookings both have no parent, and "parent is distinct from parent" is false for two NULLs,
-- so the warning never fired. Now only bookings under the same consolidation parent are exempt. Found by the rolled-back proof of 0710. NOT APPLIED until Ameya says yes.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  n := replace(d, 'and f.parent_id is distinct from o.id and o.parent_id is distinct from f.id and f.parent_id is distinct from o.parent_id',
                  'and f.parent_id is distinct from o.id and o.parent_id is distinct from f.id and (f.parent_id is null or f.parent_id is distinct from o.parent_id)');
  if n = d then
    if d like '%(f.parent_id is null or f.parent_id is distinct from o.parent_id)%' then return; end if;
    raise exception 'rks_alerts text not as expected';
  end if;
  execute n;
end $$;
