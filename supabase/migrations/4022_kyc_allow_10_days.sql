-- 4022 (Siddharth, 28 Dec 2026: "i am the admin why cant i approve 30 days? change it to 10 days and allow me to allow"): at RKS and Kinetic an Admin's go-ahead past the KYC block lasts 10 days,
-- and a short reason is enough (3 letters; it was 10 since 3317, and the button stayed grey without saying so). Only an Admin can allow it, and who, why and until when stay on record, as before.
-- Go-aheads already given keep their end date. Fedrex keeps 30 days. Undo: 4022_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4022) then raise exception '4022 has already been run. Nothing was changed.'; end if; end $g$;

create or replace function public._kyc_allow_days(p_tenant uuid) returns int language sql stable set search_path = '' as $f$ select case when public._small_check_rules(p_tenant) then 10 else 30 end $f$;
revoke all on function public._kyc_allow_days(uuid) from public, anon, authenticated;

do $x$ declare r text[]; f text := ''; d text; begin
  foreach r slice 1 in array array[
    ['public.kyc_override_grant(uuid,text)', '(case when public._small_check_rules(v_t) then 10 else 3 end)', '3'],
    ['public.kyc_override_grant(uuid,text)', 'party%'', case when public._small_check_rules(v_t) then '' (10 letters or more).'' else ''.'' end using', 'party.'' using'],
    ['public.kyc_override_grant(uuid,text)', '''Replaced by a new 30 days''', '''Replaced by a new '' || public._kyc_allow_days(v_t) || '' days'''],
    ['public.kyc_override_grant(uuid,text)', 'interval ''30 days''', 'make_interval(days => public._kyc_allow_days(v_t))'],
    ['public.kyc_override_decide(uuid,boolean,text)', '''Approved for 30 days.''', '''Approved for '' || public._kyc_allow_days(r.tenant_id) || '' days.'''],
    ['public.tg_kyc_override_answers()', '''KYC approved for 30 days: ''', '''KYC approved for '' || public._kyc_allow_days(new.tenant_id) || '' days: '''],
    ['public.kyc_block_raise(uuid,text)', 'to allow 30 days.''', 'to allow % days.'''],
    ['public.kyc_block_raise(uuid,text)', '''papers'')
    using', '''papers''), public._kyc_allow_days((select p.tenant_id from public.parties p where p.id = p_party))
    using']] loop
    if r[1] <> f then
      if f <> '' then execute d; end if;
      f := r[1]; d := pg_get_functiondef(f::regprocedure);
      insert into public._functions_before (migration, signature, body) values (4022, f, d);
    end if;
    if (length(d) - length(replace(d, r[2], ''))) / length(r[2]) <> 1 then raise exception '4022: % has changed near: %', r[1], left(r[2], 50); end if;
    d := replace(d, r[2], r[3]);
  end loop;
  execute d;
end $x$;
insert into public._functions_before (migration, signature, body) values (4022, '(done)', 'select 1');
notify pgrst, 'reload schema';
