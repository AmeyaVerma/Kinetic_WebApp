-- 1281 (KR8): two checks that other sessions added after KR2/KR3 as RKS-only now cover Kinetic too (RKS rules = ff_rules_tenant).
--   1. guard_invoice_party_gstin: the party's GSTIN is checked before a proforma / Tax Invoice (SQL 1275 made it RKS-only).
--   2. add_ff_step_file: the "Invoicing and close" steps (closing steps and the Zoho draft step) take documents (SQL 1279 made it RKS-only;
--      KR2 had already given Kinetic the same booking lifecycle).
-- RKS: ff_rules_tenant is true for RKS, so nothing changes there. Fedrex: ff_rules_tenant is false, so it stays as before.
-- The saved copy is public._kr8_gstin_before (a unique name, so it cannot collide with another session's copy table).
create table if not exists public._kr8_gstin_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('guard_invoice_party_gstin', 'add_ff_step_file');
revoke all on public._kr8_gstin_before from anon, authenticated;

do $m$
declare c record; v_new text;
begin
  if (select count(*) from public._kr8_gstin_before) <> 2 then raise exception '1281: expected 2 functions.'; end if;
  for c in select * from (values
      ('guard_invoice_party_gstin', 'if not public.is_rks_tenant(new.tenant_id) then return new; end if;',
                                    'if not public.ff_rules_tenant(new.tenant_id) then return new; end if;  -- 1281: RKS and Kinetic'),
      ('add_ff_step_file', 'and not public.is_rks_tenant(s.tenant_id) then raise exception',
                           'and not public.ff_rules_tenant(s.tenant_id) then raise exception')  -- 1281: RKS and Kinetic
    ) as t(fn, old_text, new_text)
  loop
    select def into v_new from public._kr8_gstin_before where name = c.fn;
    if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
      raise exception '1281: % does not contain the expected text exactly once; nothing changed.', c.fn;
    end if;
    execute replace(v_new, c.old_text, c.new_text);
  end loop;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('guard_invoice_party_gstin', 'add_ff_step_file') and prosrc like '%is_rks_tenant(%') then
    raise exception '1281: still RKS-only.';
  end if;
end $m$;
