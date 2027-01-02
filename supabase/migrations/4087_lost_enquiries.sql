-- 4087 (kr/162): staff record enquiries, their result and the reason. January 2027 document, change 35. RKS and Kinetic.
-- Until now the table was for Admins only. Now whoever may open the company's list of bookings may read, add and change an enquiry; only an Admin deletes one.
-- Two more reasons, and who decided is written by the database. The Lost enquiries page reads customer_figures (4086). Undo: 4087_undo.sql.
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4087) then raise exception '4087 has already been run'; end if;
  if not exists (select 1 from public._functions_before where migration = 4086) then raise exception 'Run 4086 first'; end if;
end $$;
create function pg_temp.swap(s text, a text, b text, times int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> times then raise exception '4087: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4087, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

alter table public.enquiries drop constraint enquiries_loss_reason_check;
alter table public.enquiries add constraint enquiries_loss_reason_check check (loss_reason in ('rate', 'transit_time', 'no_reply', 'no_equipment', 'no_space', 'customer_dropped', 'agent_not_confirmed'));

-- may this person work with the enquiries of the company they are in? Admins, and staff of RKS and Kinetic who may open its list of bookings
create function public.enquiries_open() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.auth_role() = 'admin' or (public.is_staff() and not public._portal_fenced() and public.ff_rules_tenant(public.auth_tenant_id())
    and (public.can('bookings.list.view') or public.can('kbookings.ff_list.view') or public.can('kbookings.nvocc_list.view'))), false) $$;
revoke all on function public.enquiries_open() from public, anon, authenticated;
grant execute on function public.enquiries_open() to authenticated;

create policy "enquiries staff read" on public.enquiries for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.enquiries_open()));
create policy "enquiries staff add" on public.enquiries for insert to authenticated with check (tenant_id = (select public.auth_tenant_id()) and (select public.enquiries_open()));
create policy "enquiries staff change" on public.enquiries for update to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.enquiries_open())) with check (tenant_id = (select public.auth_tenant_id()) and (select public.enquiries_open()));

select pg_temp.swap('public.enquiries_before_write()', $a$    new.decided_at := case when new.status = 'Open' then null else now() end;
    if new.status = 'Open' then new.decided_by_name := null; end if;
  end if;$a$, $b$    new.decided_at := case when new.status = 'Open' then null else now() end;
    new.decided_by_name := case when new.status <> 'Open' then coalesce((select p.name from public.profiles p where p.id = auth.uid()), new.decided_by_name) end; -- 4087: who is signed in, not what the page sends
  else
    new.decided_at := old.decided_at; new.decided_by_name := old.decided_by_name; -- 4087
  end if;
  if tg_op = 'INSERT' then new.created_by_name := coalesce((select p.name from public.profiles p where p.id = auth.uid()), new.created_by_name); else new.created_by_name := old.created_by_name; end if; -- 4087
  if new.booking_id is not null and not exists (select 1 from public.ff_shipments s where s.id = new.booking_id and s.tenant_id = new.tenant_id) then
    raise exception 'That booking is not in this company.' using errcode = 'foreign_key_violation';
  end if;$b$);

insert into public._functions_before (migration, signature, body) values (4087, '(done)', 'select 1');
notify pgrst, 'reload schema';
