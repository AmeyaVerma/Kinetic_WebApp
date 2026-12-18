-- Renumbered 1272 on 17 Dec: 1270 and 1271 were also used by other sessions (TDS slabs, invoice line edits). This file was APPLIED LIVE on 17 Dec as "1270";
-- its saved copy in the database is still named public._functions_1270_before (the undo uses that name).
-- 1270 (KR6): Kinetic saves approved vendor bills as Zoho bill drafts the same way RKS does.
-- zoho_begin_bill was the only Zoho function still limited to RKS (is_rks_tenant). It now uses ff_rules_tenant
-- (RKS, and Kinetic since ff_rks_rules = true). RKS: ff_rules_tenant is true for RKS, so nothing changes there.
-- Fedrex: ff_rules_tenant is false, so it stays "Not allowed." as before.
-- Kinetic's Zoho is not connected yet: until it is, the edge function stops at "Not connected" before this runs.
create table if not exists public._functions_1270_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname = 'zoho_begin_bill';
revoke all on public._functions_1270_before from anon, authenticated;

do $m$
declare v_new text; v_old text := 'if v_t is null or not public.is_rks_tenant(v_t) then raise exception ''Not allowed.''';
begin
  if (select count(*) from public._functions_1270_before) <> 1 then raise exception '1270: expected 1 function.'; end if;
  select def into v_new from public._functions_1270_before;
  if (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old) <> 1 then
    raise exception '1270: zoho_begin_bill does not contain the expected text exactly once; nothing changed.';
  end if;
  execute replace(v_new, v_old, 'if v_t is null or not public.ff_rules_tenant(v_t) then raise exception ''Not allowed.''');
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'zoho_begin_bill' and prosrc like '%is_rks_tenant(%') then
    raise exception '1270: zoho_begin_bill is still RKS-only.';
  end if;
end $m$;
