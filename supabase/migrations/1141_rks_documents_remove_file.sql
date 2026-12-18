-- 1141 RKS: anyone who uploads documents can remove an uploaded file; the reason is optional. Final decisions, 15 Dec (Documents tab):
-- "also have the option to remove uploaded file". RKS ONLY (public.is_rks_tenant). Kinetic and Fedrex keep the 0162/0280 rule
-- (the remove tick, Admin by default, with a reason).
--
-- On RKS:
--   * an uploaded file (kind 'upload'): removed by anyone with the upload tick (rb.documents.upload.use) or the remove tick;
--   * an issued, numbered document (Cargo Arrival Notice, Freight certificate): still the remove tick only (Admin by default), because
--     those numbers run without gaps;
--   * the reason may be blank; it is then stored as "Removed from the Documents tab".
-- It is still a soft delete (deleted_at, deleted_by, deleted_by_name, delete_reason), so the History tab and the audit keep it.
-- Nothing in this file runs on live until Ameya applies it.

create or replace function public.delete_ff_doc_file(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_kind text; v_rks boolean := public.is_rks_tenant(public.auth_tenant_id());
begin
  select kind into v_kind from public.ff_doc_files where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if v_rks and v_kind = 'upload' then
    if not (public.acc_gate('rb.documents.upload.use', public.auth_role() in ('admin','ops','documentation'))
            or public.acc_gate('rb.documents.remove.use', public.auth_role() = 'admin')) then
      raise exception 'You do not have access to remove documents. Ask an Admin to tick Upload documents for you.' using errcode = 'insufficient_privilege';
    end if;
  else
    if not public.acc_gate('rb.documents.remove.use', public.auth_role() = 'admin') then
      raise exception 'You do not have access to remove documents. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
    end if;
    if not v_rks and coalesce(trim(p_reason), '') = '' then
      raise exception 'A reason is required to delete a document.' using errcode = 'restrict_violation';
    end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_doc_files
     set deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = coalesce(v_me, 'Staff'),
         delete_reason = coalesce(nullif(trim(p_reason), ''), 'Removed from the Documents tab')
   where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
end $$;
revoke all on function public.delete_ff_doc_file(uuid, text) from public, anon;
grant execute on function public.delete_ff_doc_file(uuid, text) to authenticated;
