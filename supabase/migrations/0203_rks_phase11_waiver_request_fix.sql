-- Phase 11 fix: approval decision triggers cast entity_id to uuid, so the early-release request must point at a real booking (entity_id = the booking id).
create or replace function public.request_detention_waiver_release(p_ref text, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_ref text := nullif(trim(p_ref), ''); s public.ff_shipments%rowtype;
begin
  if public.auth_role() not in ('admin','ops','documentation','finance','sales') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_ref is null or coalesce(trim(p_reason), '') = '' then raise exception 'A booking reference and a reason are required.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where ref = v_ref and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if exists (select 1 from public.approvals where entity_type = 'detention_waiver_early' and entity_id = s.id::text and status = 'Pending') then
    raise exception 'A request for this booking is already waiting.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'detention_waiver_early', s.id::text, s.ref, 'Release the detention waiver early on ' || s.ref || ': ' || trim(p_reason), coalesce(v_me, 'User'), 'Pending', jsonb_build_object('reason', trim(p_reason)));
end $$;
