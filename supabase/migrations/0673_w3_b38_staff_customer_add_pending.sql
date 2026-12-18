-- 0673 (Wave 3, B38, Siddharth 11 Dec): a customer added by staff needs Admin approval, same as the other masters; an Admin's add goes straight in. Not applied by DEV 25.
-- The Customers page (rks_add_customer_or_agent, 0530) and the booking "add to master" (rks_master_add, 0303) already hold a staff add as Pending (pending_by + a 'master_addition' approval).
-- This closes the last way in: a direct insert into parties by a non-Admin at RKS. Those two functions set app.master_change_apply = '1', so they are left alone.
create or replace function public.tg_parties_staff_add_pending() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_me text;
begin
  if auth.uid() is null or current_setting('app.master_change_apply', true) = '1' or new.pending_by is not null then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) or public.is_company_admin(new.tenant_id) then return new; end if;
  if not ('Customer' = any (coalesce(new.roles, '{}'::text[]))) then return new; end if;
  v_name := coalesce(new.display_name, new.legal_name);
  select name into v_me from public.profiles where id = auth.uid();
  new.pending_by := auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (new.tenant_id, 'master_addition', new.id::text, v_name,
          'New customer: ' || v_name || ' (waiting for approval; only the person who added it can use it)',
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending',
          jsonb_build_object('table', 'parties', 'id', new.id::text, 'name', v_name));
  return new;
end $$;
drop trigger if exists parties_staff_add_pending on public.parties;
create trigger parties_staff_add_pending before insert on public.parties for each row execute function public.tg_parties_staff_add_pending();
