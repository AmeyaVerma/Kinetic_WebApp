-- 1222 (DEV 29, 16 Dec): rks_alerts and rks_mnr_boxes were slow for staff, and rks_alerts timed out (the 500s in client_errors).
-- Cause (measured on live as an RKS staff login): public.ff_steps_for(booking) costs about 37 ms a call for staff (it checks the tenant and the
-- invoice-steps gate again on every call), and rks_alerts called it once per planned step date and per container (about 94 + 94 calls), so the
-- bell and every booking page took 5.2 to 5.6 s against the 8 s limit. An Admin was 0.24 s. rks_mnr_boxes called it once per booking (about 2 of its 3 s).
-- Fix, the smallest that keeps the same answers: both functions are SECURITY DEFINER and already restrict to the person's company, so they read
-- the plain step list ff_steps_raw (0.2 ms a call) and apply the invoice-steps gate ONCE:
--   * rks_alerts: ff_steps_for(f.id) -> ff_steps_raw(f.id) in its four places, each with "and (not s.invoicing or v_inv)", where
--     v_inv = acc_gate('rb.lifecycle.invoice_steps.view', Admin) is worked out once at the top. A staff person without that tick still never
--     gets a step alert for an invoicing step, exactly as before.
--   * rks_mnr_boxes: the one ff_steps_for call becomes ff_steps_raw (it only looks for the sailing steps).
-- Done by rewriting the live function text with guarded replacements: if the text is not what was measured, nothing changes and it says so.
-- Undo: 1222_undo.sql. Check: 1222_proof.sql.
do $$
declare d text; n int;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if d like '%v_inv%' then raise notice 'rks_alerts already rewritten'; else
    if (length(d) - length(replace(d, 'public.ff_steps_for(f.id) s', ''))) / length('public.ff_steps_for(f.id) s') <> 4
       or (length(d) - length(replace(d, 's.active', ''))) / length('s.active') <> 4
       or (length(d) - length(replace(d, 'v_ops boolean;', ''))) / length('v_ops boolean;') <> 1
       or (length(d) - length(replace(d, 'v_ops := public.can_read_ff();', ''))) / length('v_ops := public.can_read_ff();') <> 1 then
      raise exception 'rks_alerts is not the version this file was written for; nothing changed';
    end if;
    d := replace(d, 'public.ff_steps_for(f.id) s', 'public.ff_steps_raw(f.id) s');
    d := replace(d, 's.active', 's.active and (not s.invoicing or v_inv)');
    d := replace(d, 'v_ops boolean;', 'v_ops boolean; v_inv boolean;');
    d := replace(d, 'v_ops := public.can_read_ff();', 'v_ops := public.can_read_ff(); v_inv := public.acc_gate(''rb.lifecycle.invoice_steps.view'', v_admin);');
    execute d;
  end if;
  d := pg_get_functiondef('public.rks_mnr_boxes()'::regprocedure);
  if d like '%ff_steps_for(f.id) s%' then
    if (length(d) - length(replace(d, 'public.ff_steps_for(f.id) s', ''))) / length('public.ff_steps_for(f.id) s') <> 1 then raise exception 'rks_mnr_boxes is not the version this file was written for; nothing changed'; end if;
    execute replace(d, 'public.ff_steps_for(f.id) s', 'public.ff_steps_raw(f.id) s');
  end if;
end $$;
