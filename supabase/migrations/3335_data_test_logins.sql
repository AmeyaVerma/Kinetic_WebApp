-- 3335 DATA (RKS audit, 25 Dec 2026): the 22 test logins are suspended ("Suspend all"). Item F35, and the sign-in side of F12.
-- Suspended, not deleted: an Admin can make one Active again under Users, and that lets it sign in again (3330). No notice goes to the Admins for these.
-- Old state: 19 were Active. TEST ops, TEST rks_only and TEST sales were already Suspended; they, Advit Prasad and Gaurang Singh (suspended people) are now also
-- refused by the sign-in service. No scheduled job signs in as any of them: the jobs run inside the database.
do $x$
declare n int; ids constant uuid[] := array[
  'e3884cda-ec1d-4e51-81f1-42579d537cb2', -- TEST admin (Kinetic admin)
  '9cf28fa8-1ea4-424c-ae1a-3d593e983c9e', -- TEST admin 2 (Kinetic admin)
  '9de0f957-22ad-4b6a-b536-0f46ee399194', -- TEST agent
  '0eb2e6f2-c692-4cb3-825f-6b42a863e90a', -- TEST customer_a
  '4b51c1b4-977e-440a-93db-bc319152ec6f', -- TEST customer_b
  '9b631ab9-7fc3-4ad6-8335-616d1e612bd9', -- TEST documentation
  'dc205bc0-d8e9-45f5-877f-458a85249679', -- TEST finance
  '9b29b5be-2c4d-4474-a764-ea49ed7e91f1', -- TEST FX accounts
  '4d502a85-6b6e-42d2-86a8-42bfda6f7e70', -- TEST FX admin (Fedrex admin)
  '4273ffce-1928-44cc-ba33-556e63ed12fc', -- TEST FX documentation
  '1d167d9d-6df0-4bb8-8584-a1b6ebc43f0e', -- TEST FX operations
  '95c09b4c-f4be-4fdb-9e15-5925e3d4d71a', -- TEST FX staff
  '11e0e4a0-651f-4bba-81b5-b1992b179e4e', -- TEST hr
  '13225ad3-39fd-4ad4-957e-ee370ddfe190', -- TEST kinetic_only
  '5162ff1e-8b55-4515-b7c5-9353eddf723e', -- TEST management
  '09dd2d58-31fb-46be-ac6b-e0be37cf30f8', -- TEST mnr
  '00f57a01-8f14-473a-ab6b-414d97fc08ae', -- TEST new staff
  '0d60dd79-2915-4114-afb6-3ad9c6744bcf', -- Test1 (customer login of 3 Nov)
  '0e590192-4ba6-48c2-bf38-d0e497570dcd'  -- Test2 (agent login of 3 Nov)
];
begin
  if (select count(*) from public.profiles where id = any (ids) and name ilike 'test%') <> 19 then raise exception '3335: the list is not the 19 test logins it was'; end if;
  if exists (select 1 from public.profiles where status = 'Active' and name ilike 'test%' and not id = any (ids)) then raise exception '3335: there is a new test login; look at it first'; end if;
  perform set_config('app.quiet_status', '1', true);
  update public.profiles set status = 'Suspended' where id = any (ids) and status = 'Active';
  get diagnostics n = row_count;
  if n > 19 then raise exception '3335: % logins would change', n; end if;
  perform set_config('app.quiet_status', '', true);
  update auth.users u set banned_until = '2999-12-31 00:00:00+00' from public.profiles p where p.id = u.id and p.status = 'Suspended' and u.banned_until is null;
  delete from auth.refresh_tokens r using public.profiles p where p.status = 'Suspended' and r.user_id = p.id::text;
  delete from auth.sessions s using public.profiles p where p.status = 'Suspended' and s.user_id = p.id;
end $x$;
