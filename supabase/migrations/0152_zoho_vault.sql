-- One-step Zoho connection (Round 4 addendum, item 13). The Zoho client id, client secret and refresh token are kept in
-- Supabase Vault, written and read only by the Zoho edge function (service role). Nothing here returns a secret to a browser
-- and nothing logs one. Connecting and disconnecting are audited (who, which company, when), never with secret values.

alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check
  check (action = any (array['INSERT', 'UPDATE', 'DELETE', 'BL_SIGNED', 'SIGNING_PIN_SET', 'SIGNING_PIN_FAILED', 'SIGNING_LOCKED_OUT',
                             'DOCUMENT_DOWNLOADED', 'VIEW_AS', 'ZOHO_CONNECTED', 'ZOHO_DISCONNECTED']));

create or replace function public.zoho_secret_set(p_name text, p_value text) returns void
language plpgsql security definer set search_path to 'public', 'vault' as $fn$
declare v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can do this.' using errcode = 'insufficient_privilege'; end if;
  select id into v_id from vault.secrets where name = p_name;
  if v_id is null then perform vault.create_secret(p_value, p_name, 'Zoho connection');
  else perform vault.update_secret(v_id, p_value, p_name, 'Zoho connection'); end if;
end $fn$;

create or replace function public.zoho_secret_get(p_name text) returns text
language plpgsql security definer set search_path to 'public', 'vault' as $fn$
declare v text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can do this.' using errcode = 'insufficient_privilege'; end if;
  select decrypted_secret into v from vault.decrypted_secrets where name = p_name;
  return v;
end $fn$;

create or replace function public.zoho_secret_delete(p_prefix text) returns void
language plpgsql security definer set search_path to 'public', 'vault' as $fn$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can do this.' using errcode = 'insufficient_privilege'; end if;
  delete from vault.secrets where name like p_prefix || '%';
end $fn$;

create or replace function public.record_zoho_audit(p_tenant uuid, p_actor uuid, p_action text, p_detail jsonb) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can do this.' using errcode = 'insufficient_privilege'; end if;
  if p_action not in ('ZOHO_CONNECTED', 'ZOHO_DISCONNECTED') then raise exception 'Unknown action.' using errcode = 'restrict_violation'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (p_tenant, 'zoho_connections', p_tenant, p_action, p_actor, 'admin', p_detail);
end $fn$;

revoke all on function public.zoho_secret_set(text, text), public.zoho_secret_get(text), public.zoho_secret_delete(text),
  public.record_zoho_audit(uuid, uuid, text, jsonb) from public, anon, authenticated;
