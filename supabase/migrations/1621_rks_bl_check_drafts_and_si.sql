-- 1621 RKS BL check reads drafts and the SI too (Ameya, 19 Dec 2026):
--   "make it run on HBL and MBL drafts too, so it starts checking those and then when it is finalised it can check it too"
--   "when we have SI draft, that means only HBL will be uploaded, so check the HBL against the SI draft"
-- save_bl_check (and save_bl_check_quiet, which calls it) took only the HBL and MBL slots. At RKS it now also takes HBL_DRAFT,
-- MBL_DRAFT and SI. A draft is saved as a check of its kind (an HBL draft as an HBL check, linked to the draft's file), so the
-- screens show it on the draft's row. An SI is saved with slot SI: no BL number row and no agent rule (the SI is the shipper's
-- instruction, not a BL), only parties, vessel, ports, packages, weight, containers and seals against the booking.
-- Kinetic and Fedrex: unchanged (the new slots are refused for them exactly as before).
-- Drafts and the SI are checked but never fill the booking by themselves; that is done in the app (blSyncPlan.ts, plan.fillable).

begin;

alter table public.bl_checks drop constraint if exists bl_checks_slot_check;
alter table public.bl_checks add constraint bl_checks_slot_check check (slot = any (array['HBL', 'MBL', 'SI']));

do $$
declare
  d text := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  pairs text[][] := array[
    array[$a$if not found or f.slot not in ('HBL', 'MBL') then raise exception 'That HBL or MBL file does not exist.'$a$,
          $a$if not found or not (f.slot in ('HBL', 'MBL') or (f.slot in ('HBL_DRAFT', 'MBL_DRAFT', 'SI') and public.is_rks_tenant(f.tenant_id))) then raise exception 'That HBL or MBL file does not exist.'$a$],
    array[$a$v_agent_txt text;$a$, $a$v_agent_txt text; v_kind text;$a$],
    array[$a$v_rule := s.booking_type in ('Import', 'Export');$a$,
          $a$v_kind := case when f.slot = 'SI' then 'SI' else replace(f.slot, '_DRAFT', '') end;
  v_rule := v_kind <> 'SI' and s.booking_type in ('Import', 'Export');$a$],
    array[$a$'label', f.slot || ' number', 'bl', p_read ->> 'bl_no', 'booking', case f.slot when 'HBL' then s.hbl_no else s.mbl_no end)$a$,
          $a$'label', v_kind || ' number', 'bl', p_read ->> 'bl_no', 'booking', case v_kind when 'HBL' then s.hbl_no when 'MBL' then s.mbl_no end)$a$],
    array[$a$

  foreach v_label in array$a$, $a$
  if v_kind = 'SI' then res := '[]'::jsonb; end if;

  foreach v_label in array$a$],
    array[$a$values (f.tenant_id, s.id, f.id, f.slot, coalesce($a$, $a$values (f.tenant_id, s.id, f.id, v_kind, coalesce($a$],
    array[$a$v_title := f.slot || ' check: '$a$, $a$v_title := replace(f.slot, '_DRAFT', ' draft') || ' check: '$a$],
    array[$a$'Check these on the ' || f.slot || ': '$a$, $a$'Check these on the ' || replace(f.slot, '_DRAFT', ' draft') || ': '$a$]
  ];
  i int;
begin
  if position('v_kind' in d) > 0 then raise exception '1621 already applied'; end if;
  for i in 1 .. array_length(pairs, 1) loop
    if (length(d) - length(replace(d, pairs[i][1], ''))) / length(pairs[i][1]) <> 1 then
      raise exception '1621: piece % not found exactly once in save_bl_check', i;
    end if;
    d := replace(d, pairs[i][1], pairs[i][2]);
  end loop;
  execute d;
end $$;

commit;
