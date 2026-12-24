-- 3301 (F2). Zoho gives a bank line a new number when the payment is categorised there. The old line is marked removed and the ERP's matches stayed on it, so
-- the money looked unused and could be matched a second time. The matches now move to the new line in the same bank read, before anyone can see it as free.
-- A new line is the same payment when account, date, amount, direction and currency agree and so does the bank's reference (or, with no reference, its text).
-- The match itself, its payment and who made it do not change; moved_from keeps the old number. The four matches lost on 24 Dec are repaired in 3309.

alter table public.bank_txn_links add column if not exists moved_from text;
comment on column public.bank_txn_links.moved_from is '3301: the bank line number this match was made on, before Zoho re-issued the line';

create or replace function public._bank_links_follow(p_tenant uuid) returns integer language plpgsql security definer set search_path to 'public' as $$
declare o record; v_to text; n int := 0;
begin
  perform set_config('app.bank_follow', '1', true);
  for o in
    select t.*, k.used from public.zoho_bank_txns t
      join (select l.txn_id, sum(l.amount) used from public.bank_txn_links l where l.tenant_id = p_tenant and l.removed_at is null group by l.txn_id) k on k.txn_id = t.txn_id
     where t.tenant_id = p_tenant and t.removed_at is not null
     order by t.txn_id
  loop
    select x.txn_id into v_to from public.zoho_bank_txns x
     where x.tenant_id = p_tenant and x.removed_at is null and x.txn_id <> o.txn_id
       and x.account_id = o.account_id and x.date = o.date and x.amount = o.amount and x.direction = o.direction and x.currency = o.currency
       and x.changed_at >= o.removed_at - interval '1 day' -- it came (or came back) when the old one went, so an older equal payment is never taken for it
       and case when public._bank_norm(x.reference) <> '' and public._bank_norm(o.reference) <> '' then public._bank_norm(x.reference) = public._bank_norm(o.reference)
                else public._bank_norm(x.description) = public._bank_norm(o.description) end
       and public._bank_txn_left(p_tenant, x.txn_id) >= o.used - 0.005
     order by (public._bank_norm(x.description) = public._bank_norm(o.description)) desc, public._bank_txn_left(p_tenant, x.txn_id) desc, x.txn_id limit 1;
    if v_to is not null then
      update public.bank_txn_links set txn_id = v_to, moved_from = coalesce(moved_from, txn_id) where tenant_id = p_tenant and txn_id = o.txn_id and removed_at is null;
      n := n + 1;
    end if;
  end loop;
  perform set_config('app.bank_follow', '', true);
  return n;
end $$;
revoke all on function public._bank_links_follow(uuid) from public, anon, authenticated;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.zoho_bank_ingest(uuid,jsonb,jsonb)', $a$declare r jsonb; v_new int := 0;$a$, $b$declare v_moved int := 0; r jsonb; v_new int := 0;$b$],
    -- a fault while moving must never stop the bank read itself; the next read tries again
    array['public.zoho_bank_ingest(uuid,jsonb,jsonb)', $a$  return jsonb_build_object('lines_new', v_new, 'lines_changed', v_changed, 'lines_removed', v_removed);$a$, $b$  begin v_moved := public._bank_links_follow(p_tenant); -- 3301
  exception when others then v_moved := -1; raise warning 'bank matches not moved: %', sqlerrm; end;
  return jsonb_build_object('lines_new', v_new, 'lines_changed', v_changed, 'lines_removed', v_removed, 'matches_moved', v_moved);$b$],
    -- the bank read is not a signed-in person: moving a salary match to the same payment's new number is not a change to the salary
    array['public._rks_salary_link_guard()', $a$begin
  if (tg_op = 'INSERT'$a$, $b$begin
  if tg_op = 'UPDATE' and coalesce(current_setting('app.bank_follow', true), '') = '1' and (to_jsonb(new) - 'txn_id' - 'moved_from') = (to_jsonb(old) - 'txn_id' - 'moved_from') then return new; end if; -- 3301
  if (tg_op = 'INSERT'$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3301: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
