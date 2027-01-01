-- A second run stops here and changes nothing; 3928_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3928 and signature = '(done)') then raise exception '3928 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3928 (Siddharth, 1 Jan 2027): "no profit and loss for anyone except me and capt khurana". At Fedrex being an Admin is no longer enough: the person must be on this list too. Nobody can read or change
-- the list from the app, so no Admin can put themselves on it. Other billing is only there to be taken off the profit, so it goes with it. RKS and Kinetic keep their own rule.
create table public.cfs_profit_viewers (user_id uuid primary key references public.profiles(id) on delete cascade, added_at timestamptz not null default now());
alter table public.cfs_profit_viewers enable row level security;
revoke all on public.cfs_profit_viewers from public, anon, authenticated;
insert into public.cfs_profit_viewers (user_id) select p.id from public.profiles p where p.role::text = 'admin' and p.name in ('Siddharth Singh', 'Capt. Rohit Khurana');

create function public.cfs_sees_profit() returns boolean language sql stable security definer set search_path to 'public' as $f$
  select coalesce(public.is_fedrex_tenant(public.auth_tenant_id()) and public.is_admin() and exists (select 1 from public.cfs_profit_viewers v where v.user_id = auth.uid()), false)
$f$;
revoke all on function public.cfs_sees_profit() from public, anon, authenticated;
grant execute on function public.cfs_sees_profit() to authenticated;

do $$ declare r record; d text;
begin
  for r in select * from (values
    ('public.cfs_profit_cards(date,date)', 'public.is_admin() is not true then raise exception ''Profit is for Admins.''', 'public.cfs_sees_profit() is not true then raise exception ''Profit is not open to you.'''),
    ('public.cfs_other_billing_save(jsonb)', 'public.is_admin() is not true', 'public.cfs_sees_profit() is not true'),
    ('public.cfs_other_billing_remove(uuid,text)', 'public.is_admin() is not true', 'public.cfs_sees_profit() is not true'),
    ('public.profit_tax_rate_set(integer,numeric)', 'not coalesce(public.is_admin(), false)', 'not coalesce(public.is_admin(), false) or public.is_fedrex_tenant(v_t) and not public.cfs_sees_profit()')) v(sig, was, now_is)
  loop
    d := pg_get_functiondef(r.sig::regprocedure);
    if (length(d) - length(replace(d, r.was, ''))) / length(r.was) <> 1 then raise exception '3928: % is not as expected. Nothing was changed.', r.sig; end if;
    insert into public._functions_before (migration, signature, body) values (3928, r.sig, d) on conflict (migration, signature) do nothing; -- the first body kept is the one from before
    execute replace(d, r.was, r.now_is);
  end loop;
end $$;

drop policy "cfs other billing admin read" on public.cfs_other_billing;
create policy "cfs other billing profit read" on public.cfs_other_billing for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.cfs_sees_profit()));
insert into public._functions_before (migration, signature, body) values (3928, '(done)', '');
notify pgrst, 'reload schema';
