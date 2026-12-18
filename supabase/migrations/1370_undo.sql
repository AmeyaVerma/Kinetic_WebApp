-- Undo 1370. Booking fields filled by a sync are put back from bl_sync_log first (only where they still hold what the sync wrote):
--   update public.ff_shipments f set <field> = null where … (see 1370_proof.sql, query 3, for the rows and fields)
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  n := replace(d, $a$  if v_status = 'mismatch' and coalesce(current_setting('app.bl_quiet', true), '') <> '1' then$a$, $a$  if v_status = 'mismatch' then$a$);
  if n <> d then execute n; end if;
end $$;
drop function if exists public.save_bl_check_quiet(uuid, jsonb, text);
drop function if exists public.bl_sync_apply(uuid, jsonb, text, uuid, uuid, jsonb, jsonb);
update public.bl_check_rules set active = false where kind = 'party_contains' and applies_to = 'MBL' and field = 'consignee' and value = 'RKS GLOBAL' and public.is_rks_tenant(tenant_id);
drop table if exists public.bl_sync_log;
