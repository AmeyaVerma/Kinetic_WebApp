-- 0290 Z7 (reduced, Siddharth 8 Dec: no exceptions card, only free-day warnings): the free-days alert in the bell now has three stages.
--   Free days end in 3 days (shown from 3 days before until the last day), Last free day today, Detention started (with the days so far).
-- Told: the same people as before (Admin, Operations, Documentation, Sales, Management). The cost shows only to people who may see detention
-- slabs (key agents.agreement.view); everyone else sees dates and days. Only the first branch of rks_alerts() changes; the rest is left as it is.
begin;
do $$
declare d text := pg_get_functiondef('public.rks_alerts()'::regprocedure); o text := d;
begin
  d := replace(d, $a$'amber'::text s, 'Free days ending on ' || d.ref t,$a$,
    $b$(case when d.days_left < 0 then 'red' else 'amber' end)::text s, (case when d.days_left < 0 then 'Detention started on ' when d.days_left = 0 then 'Last free day today on ' else 'Free days end in ' || d.days_left || ' day(s) on ' end) || d.ref t,$b$);
  d := replace(d, $a$'Free days end ' || to_char(d.free_ends_on, 'DD Mon YYYY') b, '/freight/' || d.ff_id l, 'fd-' || d.ff_id k2$a$,
    $b$(case when d.days_left < 0 then 'Free days ended ' || to_char(d.free_ends_on, 'DD Mon YYYY') || ', ' || d.over_days || ' day(s) of detention so far' || (case when public.acc_gate('agents.agreement.view', v_admin) and d.expected is not null then ' (about ' || d.currency || ' ' || d.expected || ')' else '' end) else 'Free days end ' || to_char(d.free_ends_on, 'DD Mon YYYY') end) b, '/freight/' || d.ff_id l, (case when d.days_left < 0 then 'fdx-' when d.days_left = 0 then 'fd0-' else 'fd3-' end) || d.ff_id k2$b$);
  d := replace(d, $a$d.returned_on is null and d.days_left between 0 and 2$a$, $b$d.returned_on is null and d.days_left is not null and d.days_left <= 3$b$);
  if d = o or position('fd3-' in d) = 0 or position('Last free day today' in d) = 0 or position('days_left <= 3' in d) = 0 then raise exception 'rks_alerts patch did not apply'; end if;
  execute d;
end $$;
commit;
