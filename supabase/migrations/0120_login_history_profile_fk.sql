-- Lets the login history screen show who signed in: PostgREST joins through a
-- declared foreign key, and login_history.user_id had none. Deleting a person
-- removes their history with them.
alter table public.login_history
  add constraint login_history_user_fk foreign key (user_id) references public.profiles(id) on delete cascade;
notify pgrst, 'reload schema';
