-- For a COPY only: switches the rules under the customer portal of Kinetic off, so the ERP's own suites test the ERP's own rules (SQL 3500 to 3758) on a copy that also has 3800 to 3830.
-- Run: psql -v ON_ERROR_STOP=1 -d <copy> -f tests/portal/rules-off.sql   (before the suites of the ERP; never on the live database)
-- With the rules on, the customer approves a House BL first and a login needs a full KYC: tests/kinetic/kl-portal-db.sql tests that.
do $$ begin
  if to_regprocedure('public._portal_rules_on(uuid)') is null then return; end if;
  update public.kl_settings set value = 'false' where key = 'portal_rules';
  grant execute on function public.kl_customer_booking(uuid), public.kl_customer_invoices(uuid), public.kl_customer_my_bookings() to authenticated; -- closed by 3824
end $$;
