-- Rolled-back proof for 0895. Run from supabase/migrations with psql as the owner. Nothing is kept.
begin;
\i 0895_party_contacts_primary.sql
select 'columns present' as check, count(*) = 2 as ok from information_schema.columns
 where table_schema = 'public' and table_name = 'party_authorized_persons' and column_name in ('department', 'is_primary');
do $$
declare p uuid; a uuid; b uuid; n int;
begin
  select id into p from public.parties limit 1;
  if p is null then raise notice 'no party; skipped'; return; end if;
  insert into public.party_authorized_persons (tenant_id, party_id, name, contact_number) select tenant_id, id, 'Proof A', '+91 90000 00001' from public.parties where id = p returning id into a;
  insert into public.party_authorized_persons (tenant_id, party_id, name) select tenant_id, id, 'Proof B' from public.parties where id = p returning id into b;
  perform public.set_primary_contact(a);
  perform public.set_primary_contact(b);
  select count(*) into n from public.party_authorized_persons where party_id = p and is_primary;
  if n <> 1 then raise exception 'PROOF FAILED: % primary contacts', n; end if;
  begin
    update public.party_authorized_persons set is_primary = true where id = a;
    raise exception 'PROOF FAILED: two primaries allowed';
  exception when unique_violation then raise notice 'second primary refused, as it should be';
  end;
end $$;
rollback;
