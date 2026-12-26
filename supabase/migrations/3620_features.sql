-- A second run stops here and changes nothing; 3620_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3620 and signature = '(done)') then raise exception '3620 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3620 The company switches in one place (A1: S1, Y23). Nothing on screen changes by this file alone: every new switch starts OFF for Kinetic.
-- 1. tenants.company_kind says which company a row is ('rks', 'kinetic', 'fedrex'). It is filled once, from the name. The database's "is this RKS" tests read
--    this mark instead of the name, so renaming RKS no longer switches its rules off. All three companies get the answers they had.
-- 2. feature_on(company, key): RKS always; any other company while its row in kl_settings is true. my_features(): the open company's switches, for the screens.
-- 3. The switches of round two for Kinetic, all false. The package that builds a feature sets its own key to true in its last migration.
--    A new company (Fedrex, later) needs only its own rows in kl_settings.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

-- ---------- 1. the mark
alter table public.tenants add column if not exists company_kind text;
update public.tenants set company_kind = case when name ilike 'rks%' then 'rks' when name ilike 'fedrex%' then 'fedrex' else 'kinetic' end where company_kind is null;
do $x$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.tenants'::regclass and conname = 'tenants_company_kind_ok') then
    alter table public.tenants add constraint tenants_company_kind_ok check (company_kind in ('rks', 'kinetic', 'fedrex'));
  end if;
  if (select count(*) from public.tenants where company_kind = 'rks') <> 1 then raise exception '3620: exactly one company must be marked as RKS'; end if;
end $x$;
comment on column public.tenants.company_kind is 'Which company this is: rks, kinetic or fedrex. The rules read this mark, never the name.';

-- the tests that read the name
select pg_temp.swap(3620, 'public.is_rks_tenant(uuid)', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public._rks_tenant(uuid)', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public.fin_kind(uuid)', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public._require_rks_admin()', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public.company_chooser_counts()', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public.assign_ff_ref()', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public.data_use_pending(uuid,text)', $a$tn.name ilike 'rks%'$a$, $b$tn.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public.save_invoice(jsonb)', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$);
select pg_temp.swap(3620, 'public.create_tax_invoice(uuid)', $a$t.name ilike 'rks%'$a$, $b$t.company_kind = 'rks'$b$, 2);

-- ---------- 2. one question for every switch
create or replace function public.feature_on(p_tenant uuid, p_key text) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select public.is_rks_tenant(p_tenant) or public._kl_feature(p_tenant, p_key)
$function$;
revoke all on function public.feature_on(uuid, text) from public, anon;
grant execute on function public.feature_on(uuid, text) to authenticated, service_role;
comment on function public.feature_on(uuid, text) is 'Is this feature on for this company? RKS always; another company while kl_settings says true for the key.';

-- '*' stands for every key: RKS has all of them. A portal login is told only about switches named portal_...
create or replace function public.my_features() returns text[] language sql stable security definer set search_path to 'public' as $function$
  select case when public.is_rks_tenant(c.id) then array['*']
    else coalesce((select array_agg(s.key order by s.key) from public.kl_settings s
                    where s.tenant_id = c.id and s.value = 'true'::jsonb and (public.is_staff() or s.key like 'portal\_%')), '{}'::text[]) end
    from (select public.auth_tenant_id() as id) c
$function$;
revoke all on function public.my_features() from public, anon;
grant execute on function public.my_features() to authenticated, service_role;
comment on function public.my_features() is 'The switches that are on for the open company, the same answers as feature_on. {*} = all of them (RKS).';

-- ---------- 3. round two, all off
insert into public.kl_settings (tenant_id, key, value, note, updated_by)
select t.id, v.key, 'false'::jsonb, v.note, 'migration 3620' from public.tenants t cross join (values
  -- system
  ('salary',                 'Salary screen like RKS'),
  ('report_problem',         'Report a problem, with its bell'),
  ('mail_needs_sender',      'No mail is queued without a sender'),
  ('credit_limit_off',       'Credit limits are not shown'),
  ('comment_tick',           'Comments need their own tick'),
  ('portal_money_roles',     'Portal: only Admin and Accounts logins see money'),
  -- money
  ('nv_profit',              'NVOCC profit per booking and month'),
  ('freight_profit',         'Freight profit by the RKS rule'),
  ('finance_nvocc',          'Finance pages include NVOCC bookings'),
  ('owed_one_figure',        'What customers owe: one figure everywhere'),
  ('unbilled_one_list',      'Unbilled bookings: one list everywhere'),
  ('rates_missing',          'Card: buy, sell or freight terms missing'),
  ('freight_soa',            'Freight agent SOA on the RKS sheet'),
  ('money_screens',          'Smaller money screens like RKS'),
  ('customer_summary_nvocc', 'Customer summary includes NVOCC'),
  ('enquiry_calls',          'Enquiries with next call and valid till'),
  -- payments and papers
  ('purchase_once',          'The same line or vendor invoice cannot be added twice'),
  ('bank_nvocc',             'Bank matching works on NVOCC bookings'),
  ('payment_checks',         'Payment checks like RKS'),
  ('cash_limit',             'Cash of Rs 2,00,000 or more is refused'),
  ('no_bank_line',           'List: paid with no bank line'),
  ('money_history',          'Full history on money records'),
  ('issued_copy',            'The issued invoice PDF is kept once'),
  ('payment_step',           'Payment received follows the invoices'),
  ('notes_like_rks',         'Credit and debit notes like RKS'),
  ('nv_bill_types',          'NVOCC: detention and repair invoice types'),
  ('freight_certificate',    'Freight certificate from the sell rate'),
  ('file_rules',             'Files are removed with a reason and can be put back'),
  ('bl_check',               'BL checker'),
  -- bookings
  ('booking_top',            'New booking top, freight'),
  ('nv_booking_top',         'New booking top, NVOCC'),
  ('nv_glance',              'Booking at a glance'),
  ('pass_to',                'Pass to a colleague'),
  ('next_move',              'It is your turn notices'),
  ('alerts_by_job',          'Alerts by job'),
  ('booking_lists',          'Bookings lists like RKS'),
  ('sailing_dates',          'Change sailing dates in one window'),
  ('nv_history',             'NVOCC history staff can read'),
  ('hide_records',           'Hide with a reason instead of delete'),
  ('booking_small',          'Smaller booking changes'),
  ('hold_reasons',           'Hold reasons from a list'),
  ('invoicing_tab_tick',     'The Invoicing tab follows its own tick'),
  ('done_motion',            'Done animations'),
  -- home and menus
  ('my_work',                'My work today'),
  ('delivery_orders',        'Delivery orders page'),
  ('one_home',               'One Home for admins'),
  ('md_view',                'MD view'),
  ('menu_fit',               'Menu that fits'),
  ('everything',             'Everything page'),
  ('search_more',            'Top search finds more'),
  -- off until the owner says yes, or until a connection exists
  ('nv_freight_certificate', 'Freight certificate on our own House BL'),
  ('nv_icd_no_cfs',          'NVOCC imports to an ICD: no job order step'),
  ('zoho_open_list',         'List of payments still open in Zoho')) v(key, note)
 where t.company_kind = 'kinetic'
on conflict (tenant_id, key) do nothing;

insert into public._functions_before (migration, signature, body) values (3620, '(done)', 'select 1');
notify pgrst, 'reload schema';
