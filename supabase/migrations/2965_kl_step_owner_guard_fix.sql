/* 23 Dec: this guard read new.step_key and new.key in one expression, and each table has only one of them, so every staff tick on a Kinetic NVOCC booking was refused with
   'record "new" has no field "step_key"' (Admins return before it). The steps are saved as lc_freight_invoice, so the invoice rule never matched either. */
create or replace function public.guard_kl_step_owner() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_row jsonb := to_jsonb(coalesce(new, old)); v_ten uuid; v_key text; v_inv boolean;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  v_ten := coalesce(nullif(v_row ->> 'tenant_id', '')::uuid, public.auth_tenant_id());
  if not public.kl_tenant(v_ten) or coalesce(public.auth_role(), '') = 'admin' then return coalesce(new, old); end if;
  v_key := regexp_replace(coalesce(v_row ->> 'step_key', v_row ->> 'key', ''), '^lc_', '');
  v_inv := v_key in ('freight_invoice', 'local_invoice', 'payment_received');
  if v_inv and not public.can('rb.lifecycle.invoice_steps.use') then
    raise exception 'Invoice steps are ticked by Accounts. Ask Sudarshan or an Admin.' using errcode = '42501';
  end if;
  if not v_inv and exists (select 1 from public.lifecycle_invoice_only o where o.user_id = auth.uid()) then
    raise exception 'You tick the invoice steps only. Operations ticks this step.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
do $t$
declare ch uuid := '0137b53c-1264-43df-82ca-938a564fc977'; t uuid := '346b813c-572d-487a-ba55-e800f04753fd'; b uuid; e text;
begin
  begin
    update public.profiles set active_tenant_id = t where id = ch;
    select id into b from public.bookings x where tenant_id = t and not coalesce(cancelled, false) and not coalesce(voided, false) and not exists (select 1 from public.booking_milestones m where m.booking_id = x.id and m.key like 'lc_%') limit 1;
    perform set_config('request.jwt.claims', json_build_object('sub', ch, 'role', 'authenticated')::text, true);
    insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (t, b, 'lc_si', now(), 'x');
    insert into public.kl_step_plans (booking_id, step_key, step_name, box_step, planned_on) values (b, 'lc_vgm', 'VGM', false, current_date);
    raise exception 'TESTS_OK';
  exception when others then if sqlerrm <> 'TESTS_OK' then raise; end if; end;
end $t$;
