-- 4038 (kr/072, 28 Dec 2026): the company boundary, two places. Undo: 4038_undo.sql
-- (a) Nine Kinetic functions compare the record's company with the company that is open in the same strict way as the rest. Timed jobs, which run without a person,
--     are treated as before. Each function is changed from its text of the day, in that one comparison only.
-- (b) An invoice is made out to a party of its own company. Checked only when an invoice is made or its party changes, so an old invoice can still be edited.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4038 and signature = '(done)') then raise exception '4038 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $x$ declare s text; d text; e text; begin
  foreach s in array array[
    'public.kl_release_problem(uuid)',
    'public.kl_settlement_agent_answer(uuid,boolean,text)',
    'public.kl_do_payment_problem(uuid)',
    'public.kl_request_dnd_waiver(uuid,uuid,integer,text)',
    'public.kl_set_booking_slot_costs(uuid,jsonb)',
    'public.kl_release_bl(uuid)',
    'public.kl_set_do_check(uuid,text,boolean)',
    'public.kl_set_surrender_step(uuid,text,boolean,text)'] loop
    d := pg_get_functiondef(s::regprocedure);
    if (select count(*) from regexp_matches(d, '\w+(\.\w+)? <> public\.auth_tenant_id\(\)', 'g')) <> 1 then raise exception '4038: % has changed. Nothing was changed.', s; end if;
    e := regexp_replace(d, '(\w+(\.\w+)?) <> public\.auth_tenant_id\(\)', 'coalesce(\1 <> public.auth_tenant_id(), auth.uid() is not null)');
    insert into public._functions_before (migration, signature, body) values (4038, s, d);
    execute e;
  end loop;
  s := 'public.kl_box_clock(uuid)'; d := pg_get_functiondef(s::regprocedure);
  e := regexp_replace(d, 'if not \((v_t = public\.auth_tenant_id\(\) and .*)\) then raise exception ''Not allowed''', 'if coalesce(not (\1), auth.uid() is not null) then raise exception ''Not allowed''');
  if e = d then raise exception '4038: % has changed. Nothing was changed.', s; end if;
  insert into public._functions_before (migration, signature, body) values (4038, s, d);
  execute e;
end $x$;

create function public.guard_invoice_party_company() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if tg_op = 'UPDATE' and new.party_id is not distinct from old.party_id and new.tenant_id is not distinct from old.tenant_id then return new; end if; -- saving an invoice writes the same party again
  if new.party_id is not null and exists (select 1 from public.parties p where p.id = new.party_id and p.tenant_id <> new.tenant_id) then
    raise exception 'That party does not exist in the master. Choose it from the list, or add it to the master first.' using errcode = 'restrict_violation';
  end if;
  return new;
end $f$;
revoke all on function public.guard_invoice_party_company() from public, anon, authenticated;
create trigger ab_guard_invoice_party_company before insert or update of party_id, tenant_id on public.invoices for each row execute function public.guard_invoice_party_company();

insert into public._functions_before (migration, signature, body) values (4038, '(done)', 'select 1');
notify pgrst, 'reload schema';
