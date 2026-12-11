-- 0701 (login code by email, RLS): APPLY ONLY AFTER the mail is connected AND security_settings.login_email_otp is true. NOT APPLIED.
-- A restrictive SELECT policy: while the code is required and not yet entered in this sign-in, the data tables show nothing. login_code_ok() is true whenever the switch is off, so this is harmless before then.
do $$
declare t text;
begin
  foreach t in array array['ff_shipments','bookings','invoices','parties','ff_rate_lines','ff_agent_rates','approvals','vendors'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists login_code_required on public.%I', t);
      execute format('create policy login_code_required on public.%I as restrictive for select to authenticated using ((select public.login_code_ok()))', t);
    end if;
  end loop;
end $$;
