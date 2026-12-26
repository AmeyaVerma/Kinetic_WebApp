-- 0253 (Kinetic K5a: the server-side "RKS Freight FWD rules" become a per-company switch). APPLIED 7 Dec 2026 on Ameya's yes (as k5a_ff_rules_switch_0253). Written 7 Dec 2026.
-- Today ~45 database rules (hold/close/reopen, per-person ticks, hazardous approval, VGM, container ISO, HS, mode lock, key-after-invoice,
-- print edits, free time/detention tracker, BL check, lifecycle steps) apply only when the company name starts with "rks".
-- K5 turns the same rules on for Kinetic Freight FWD. This step adds the switch and points the FF rules at it.
-- The switch is OFF for Kinetic here, so after this migration NOTHING changes for either company (RKS stays on, Kinetic stays off).
-- It is flipped for Kinetic at the end of K5, together with the screens (a separate approval).

alter table public.tenants add column if not exists ff_rks_rules boolean not null default false;
update public.tenants set ff_rks_rules = true where name ilike 'rks%';

create or replace function public.ff_rules_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select t.ff_rks_rules from public.tenants t where t.id = p_tenant), false) or public.is_rks_tenant(p_tenant)
$$;
revoke execute on function public.ff_rules_tenant(uuid) from public, anon;
grant execute on function public.ff_rules_tenant(uuid) to authenticated, service_role;

-- Point the Freight FWD rules at the switch. Only these functions change (company comms, push, digests, KYC, party rules, Zoho invoicing,
-- credit-note rules, FX proof rule, NVOCC booking rules and the company chooser stay RKS-only on purpose; see FOR_TEST).
do $$
declare r record; d text; nd text; fns text[] := array[
  'ff_container_totals','ff_container_vgm','ff_hazardous_approval','ff_lifecycle_defaults','ff_recompute_after_insert','ff_voyage_fill',
  'guard_agent_active','guard_container_iso','guard_ff_booking_edit2','guard_ff_closed_edit','guard_ff_container','guard_ff_container_count',
  'guard_ff_hs','guard_ff_key_after_invoice','guard_ff_mode_change','guard_ff_new_booking','guard_ff_print_edit','guard_ff_refs',
  'guard_tab_edit','request_booking_close','request_booking_reopen','rks_detention_tracker','save_bl_check','tick_ff_step'];
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any (fns) loop
    d := pg_get_functiondef(r.oid);
    nd := replace(d, 'public.is_rks_tenant(', 'public.ff_rules_tenant(');
    nd := regexp_replace(nd, 'exists \(select 1 from public\.tenants (\w+) where \1\.id = ([a-z_.]+) and \1\.name ilike ''rks%''\)', 'public.ff_rules_tenant(\2)', 'g');
    if nd ~* 'ilike ''rks%''' then raise exception 'K5a: % still has a name test', r.proname; end if;
    if nd = d then raise exception 'K5a: % had no company test to switch', r.proname; end if;
    execute nd;
  end loop;
end $$;
