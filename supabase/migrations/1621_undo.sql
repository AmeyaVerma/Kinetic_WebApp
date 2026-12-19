-- Undo 1621: save_bl_check takes only HBL and MBL again, and the SI checks are removed (draft checks stay as HBL/MBL checks).
begin;

do $$
declare
  d text := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  pairs text[][] := array[
    array[$a$if not found or not (f.slot in ('HBL', 'MBL') or (f.slot in ('HBL_DRAFT', 'MBL_DRAFT', 'SI') and public.is_rks_tenant(f.tenant_id))) then raise exception 'That HBL or MBL file does not exist.'$a$,
          $a$if not found or f.slot not in ('HBL', 'MBL') then raise exception 'That HBL or MBL file does not exist.'$a$],
    array[$a$v_agent_txt text; v_kind text;$a$, $a$v_agent_txt text;$a$],
    array[$a$v_kind := case when f.slot = 'SI' then 'SI' else replace(f.slot, '_DRAFT', '') end;
  v_rule := v_kind <> 'SI' and s.booking_type in ('Import', 'Export');$a$, $a$v_rule := s.booking_type in ('Import', 'Export');$a$],
    array[$a$'label', v_kind || ' number', 'bl', p_read ->> 'bl_no', 'booking', case v_kind when 'HBL' then s.hbl_no when 'MBL' then s.mbl_no end)$a$,
          $a$'label', f.slot || ' number', 'bl', p_read ->> 'bl_no', 'booking', case f.slot when 'HBL' then s.hbl_no else s.mbl_no end)$a$],
    array[$a$
  if v_kind = 'SI' then res := '[]'::jsonb; end if;
$a$, $a$
$a$],
    array[$a$values (f.tenant_id, s.id, f.id, v_kind, coalesce($a$, $a$values (f.tenant_id, s.id, f.id, f.slot, coalesce($a$],
    array[$a$v_title := replace(f.slot, '_DRAFT', ' draft') || ' check: '$a$, $a$v_title := f.slot || ' check: '$a$],
    array[$a$'Check these on the ' || replace(f.slot, '_DRAFT', ' draft') || ': '$a$, $a$'Check these on the ' || f.slot || ': '$a$]
  ];
  i int;
begin
  if position('v_kind' in d) = 0 then raise exception '1621 is not applied'; end if;
  for i in 1 .. array_length(pairs, 1) loop
    if (length(d) - length(replace(d, pairs[i][1], ''))) / length(pairs[i][1]) <> 1 then
      raise exception '1621 undo: piece % not found exactly once', i;
    end if;
    d := replace(d, pairs[i][1], pairs[i][2]);
  end loop;
  execute d;
end $$;

delete from public.bl_checks where slot = 'SI';
alter table public.bl_checks drop constraint if exists bl_checks_slot_check;
alter table public.bl_checks add constraint bl_checks_slot_check check (slot = any (array['HBL', 'MBL']));

commit;
