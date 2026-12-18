-- Rolled-back proof for 0700 + 0701. Run as the SQL editor owner; everything is undone at the end. Change nothing live.
begin;
\i 0700_login_email_code.sql
\i 0701_login_email_code_rls.sql
-- 1) off by default
select public.login_otp_needed() as needed_when_off;  -- expect none (no auth.uid in the editor, so none)
-- 2) issue, wrong code, right code (as service: issue; as user: check)
do $$
declare u uuid := (select id from auth.users limit 1); c text; r jsonb;
begin
  update public.security_settings set value = 'true'::jsonb where key = 'login_email_otp';
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated', 'session_id', 'proof-session')::text, true);
  perform set_config('role', 'authenticated', true);
  raise notice 'needed before code: %', public.login_otp_needed();      -- email
  raise notice 'rls ok before code: %', public.login_code_ok();          -- false
  perform set_config('role', 'postgres', true);
  c := public.login_otp_issue(u);
  begin perform public.login_otp_issue(u); raise notice 'FAIL: second issue allowed'; exception when restrict_violation then raise notice 'second issue within 30s refused: ok'; end;
  perform set_config('role', 'authenticated', true);
  r := public.login_otp_check('000000'); raise notice 'wrong code: %', r;
  r := public.login_otp_check(c);        raise notice 'right code: %', r;   -- ok true
  r := public.login_otp_check(c);        raise notice 'reuse: %', r;        -- refused
  raise notice 'needed after: %, rls ok after: %', public.login_otp_needed(), public.login_code_ok(); -- none, true
end $$;
rollback;
