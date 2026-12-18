-- 1222 undo: puts rks_alerts and rks_mnr_boxes back to calling ff_steps_for (slower for staff).
do $$
declare d text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if d like '%v_inv%' then
    d := replace(d, 'public.ff_steps_raw(f.id) s', 'public.ff_steps_for(f.id) s');
    d := replace(d, ' and (not s.invoicing or v_inv)', '');
    d := replace(d, ' v_inv := public.acc_gate(''rb.lifecycle.invoice_steps.view'', v_admin);', '');
    d := replace(d, 'v_ops boolean; v_inv boolean;', 'v_ops boolean;');
    execute d;
  end if;
  d := pg_get_functiondef('public.rks_mnr_boxes()'::regprocedure);
  if d like '%ff_steps_raw(f.id) s%' then execute replace(d, 'public.ff_steps_raw(f.id) s', 'public.ff_steps_for(f.id) s'); end if;
end $$;
