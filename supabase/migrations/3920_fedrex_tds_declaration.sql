-- A second run stops here and changes nothing; 3920_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3920 and signature = '(done)') then raise exception '3920 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3920 (Siddharth, 30 Dec 2026, "implement for all companies"; this is the Fedrex part, RKS and Kinetic are 4056):
-- 1. "make the tds certificate not mandatory": the payment and that invoice's own tax invoice wait for no declaration (as before).
-- 2. "if a TDS certificate isn't received in 3 days of issuing a tax invoice, the next booking's proforma can be made and sent but tax invoice wont be made": cfs_issue_invoice refuses the tax
--    invoice of the same customer (or the same PAN) on another job order, and names what is waited for. The right declaration lets it go at once.
-- 3. "crosscheck all tds certificates ... with the format given and the invoice details": a file is kept as the declaration only when it is our format, filled in, on a letterhead, signed and
--    stamped (the rule of 4014, read here, not changed) or Form 16A, and its customer, PAN, invoice number, date and amounts are those of the invoice. An Admin can let one file through with a reason.
-- 4. "number of TDS declarations pending": cfs_tds_pending.
-- Declarations already on a payment are not touched (none on 30 Dec). Only Fedrex's own tables and functions; each answer is written to tds_letter_checks (4014), which holds the company.
alter table public.cfs_invoices add column issued_at timestamptz;
comment on column public.cfs_invoices.issued_at is '3920: when the tax invoice was made. Empty on those made before: their invoice date counts.';

insert into public._functions_before (migration, signature, body) select 3920, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_issue_invoice(uuid,text,date)', 'public.cfs_receipt_before()', 'public.cfs_invoice_before()']) s;

-- ---------- reading what is on the paper
-- an amount as typed ("INR 4,20,467.00"). A scan that drops the point gives two readings, both are looked at
create function public._cfs_tds_amounts(p text) returns numeric[] language plpgsql immutable set search_path to 'public' as $f$
declare s text := translate(regexp_replace(upper(coalesce(p, '')), '(INR|RS\.?|₹)', ' ', 'g'), 'OQIL|', '00111'); m text; d text;
begin
  m := btrim(substring(s from '[0-9][0-9,. ]*'), ' ,.'); d := regexp_replace(m, '[^0-9]', '', 'g');
  if m is null or d = '' or length(d) > 15 then return '{}'; end if;
  if m ~ '[.] ?[0-9]{1,2}$' then return array[(regexp_replace(regexp_replace(m, '[.] ?[0-9]{1,2}$', ''), '[^0-9]', '', 'g') || '.' || substring(m from '[.] ?([0-9]{1,2})$'))::numeric]; end if;
  if m ~ '[ ,][0-9]{2}$' then return array[d::numeric, d::numeric / 100]; end if;
  return array[d::numeric];
end $f$;
create function public._cfs_tds_near(p_read numeric[], p_want numeric, p_by numeric) returns boolean language sql immutable set search_path to 'public' as $f$
  select p_want is not null and exists (select 1 from unnest(p_read) x where abs(x - p_want) <= p_by) $f$;
create function public._cfs_tds_date_on(p text, p_day date) returns boolean language sql immutable set search_path to 'public' as $f$
  select exists (select 1 from unnest(array['DDMMYYYY', 'FMDDFMMMYYYY', 'DDMONYYYY', 'FMDDMONYYYY', 'DDFMMONTHYYYY', 'FMDDMONTHYYYY', 'DDMMYY', 'DDMONYY', 'YYYYMMDD', 'MONDDYYYY']) k
    where strpos(public._tds_fold(regexp_replace(upper(coalesce(p, '')), '([0-9])(ST|ND|RD|TH)\M', '\1', 'g')), public._tds_fold(to_char(p_day, k))) > 0) $f$;

-- ---------- the day it was made, the TDS cut, is the declaration in
create function public._cfs_tds_made(i public.cfs_invoices) returns date language sql stable set search_path to 'public' as $f$
  select case when i.status = 'issued' then coalesce((i.issued_at at time zone 'Asia/Kolkata')::date, i.invoice_date) end $f$;
create function public._cfs_tds_open(p_tenant uuid) returns table (id uuid, tds numeric) language sql stable security definer set search_path to 'public' as $f$
  select r.invoice_id, sum(r.tds_amount) from public.cfs_receipts r join public.cfs_invoices i on i.id = r.invoice_id and i.tenant_id = p_tenant and i.status <> 'cancelled' and i.deleted_at is null
   where r.tenant_id = p_tenant and r.voided_at is null and r.tds_amount > 0 group by 1 having bool_and(r.tds_letter_path is null) $f$;
-- tax invoices of this customer, or of the same PAN, made more than 3 days ago with TDS cut and no declaration. Not those of the job order asked for
create function public._cfs_tds_late(p_tenant uuid, p_customer uuid, p_jo uuid) returns table (id uuid, no text, jo_no text, customer text, made_on date) language sql stable security definer set search_path to 'public' as $f$
  with pan as (select upper(coalesce(nullif(btrim(c.pan), ''), substr(btrim(c.gstin), 3, 10))) p from public.cfs_customers c where c.id = p_customer and c.tenant_id = p_tenant)
  select i.id, i.invoice_no, j.jo_no, i.customer_name, public._cfs_tds_made(i) from public._cfs_tds_open(p_tenant) o join public.cfs_invoices i on i.id = o.id left join public.cfs_job_orders j on j.id = i.job_order_id
    left join public.cfs_customers c on c.id = i.customer_id
   where i.status = 'issued' and (p_jo is null or i.job_order_id is distinct from p_jo) and (now() at time zone 'Asia/Kolkata')::date > public._cfs_tds_made(i) + 3
     and (i.customer_id = p_customer or exists (select 1 from pan where length(pan.p) = 10 and pan.p = upper(coalesce(nullif(btrim(c.pan), ''), substr(btrim(c.gstin), 3, 10)))))
   order by 5, 2 $f$;

-- ---------- the paper against this invoice
create function public._cfs_tds_against(p_kind text, p_text text, i public.cfs_invoices) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t text := regexp_replace(upper(coalesce(p_text, '')), '\s+', ' ', 'g'); sg text; c public.cfs_customers; v_us text; v_uspan text; v_pan text; tds numeric; pct numeric; m text[]; v_from date; v_to date; off text[] := '{}';
  r_net numeric[]; r_tds numeric[]; r_tot numeric[]; r_paid numeric[]; no text := case when i.status = 'draft' then coalesce(i.proforma_no, i.invoice_no) else i.invoice_no end;
  g constant text := '[^A-Z0-9]*'; say constant text := 'FM99,99,99,99,990.00';
begin
  select * into c from public.cfs_customers where id = i.customer_id; v_pan := upper(coalesce(nullif(btrim(i.customer_pan), ''), nullif(btrim(c.pan), ''), substr(btrim(i.customer_gstin), 3, 10)));
  select coalesce(sum(tds_amount), 0) into tds from public.cfs_receipts where invoice_id = i.id and voided_at is null and tds_amount > 0;
  if p_kind = 'certificate' then -- Form 16A: this customer's (looked at before), ours, and for the quarter the TDS was cut in
    select public._tds_letter_name(coalesce((select value from public.cfs_config where tenant_id = i.tenant_id and key = 'legal_name'), 'FEDREX TERMINALS')), upper((select value from public.cfs_config where tenant_id = i.tenant_id and key = 'pan')) into v_us, v_uspan;
    if strpos(public._tds_fold(t), public._tds_fold(v_us)) = 0 and (coalesce(length(v_uspan), 0) <> 10 or strpos(public._tds_fold(t), public._tds_fold(v_uspan)) = 0) then
      return jsonb_build_object('ok', false, 'kind', 'not-us', 'why', 'This TDS certificate is not made out to us: our name and PAN are not on it.'); end if;
    m := regexp_match(t, '([0-3]?[0-9])[-/ .]([A-Z]{3}|[01]?[0-9])[-/ .](20[0-9]{2}) ?(?:TO|-) ?([0-3]?[0-9])[-/ .]([A-Z]{3}|[01]?[0-9])[-/ .](20[0-9]{2})');
    if m is not null then begin v_from := make_date(m[3]::int, case when m[2] ~ '^[0-9]' then m[2]::int else extract(month from to_date(m[2], 'MON'))::int end, m[1]::int);
      v_to := make_date(m[6]::int, case when m[5] ~ '^[0-9]' then m[5]::int else extract(month from to_date(m[5], 'MON'))::int end, m[4]::int); exception when others then v_from := null; v_to := null; end; end if;
    if v_from is not null and v_to is not null and tds > 0 and not exists (select 1 from public.cfs_receipts where invoice_id = i.id and voided_at is null and tds_amount > 0 and received_on between v_from and v_to) then
      return jsonb_build_object('ok', false, 'kind', 'mismatch', 'why', 'This TDS certificate is for ' || to_char(v_from, 'DD Mon YYYY') || ' to ' || to_char(v_to, 'DD Mon YYYY') || '. The TDS on this invoice was cut outside those dates.'); end if;
    return jsonb_build_object('ok', true);
  end if;
  sg := coalesce(substring(t from 'AGAINST' || g || 'INVOICE(.*?)NET' || g || 'AMOUNT'), substring(regexp_replace(t, '([A-Z])0([A-Z])', '\1O\2', 'g') from 'AGAINST' || g || 'INVOICE(.*?)NET' || g || 'AMOUNT'));
  pct := (regexp_match(replace(substring(t from 'DEDUCTED' || g || 'TDS(.*?)AGAINST' || g || 'INVOICE'), ',', '.'), '[0-9]+(?:\.[0-9]+)?'))[1]::numeric;
  r_net := public._cfs_tds_amounts(substring(t from 'NET' || g || 'AMOUNT[ :.-]*(.*?)TDS' || g || 'AMOUNT'));
  r_tds := public._cfs_tds_amounts(substring(t from 'TDS' || g || 'AMOUNT[ :.-]*(.*?)TOTAL' || g || 'AMOUNT'));
  r_tot := public._cfs_tds_amounts(substring(t from 'TOTAL' || g || 'AMOUNT[ :.-]*(.*?)PAID' || g || 'AMOUNT'));
  r_paid := public._cfs_tds_amounts(substring(t from 'PAID' || g || 'AMOUNT[ :.-]*(.*?)WE' || g || 'HEREBY'));
  if tds = 0 then tds := round(i.subtotal * coalesce(pct, 2) / 100, 2); end if;
  if not public._cfs_tds_near(r_net, i.subtotal, 2) then off := off || format('net amount %s, the invoice has %s', coalesce(to_char(r_net[1], say), 'not readable'), to_char(i.subtotal, say)); end if;
  if not public._cfs_tds_near(r_tds, tds, greatest(2, tds * 0.002)) then off := off || format('TDS amount %s, we have %s', coalesce(to_char(r_tds[1], say), 'not readable'), to_char(tds, say)); end if;
  if not public._cfs_tds_near(r_tot, i.total, 2) then off := off || format('total amount %s, the invoice has %s', coalesce(to_char(r_tot[1], say), 'not readable'), to_char(i.total, say)); end if;
  if not public._cfs_tds_near(r_paid, i.total - tds, greatest(3, tds * 0.002)) then off := off || format('paid amount %s, it should be %s', coalesce(to_char(r_paid[1], say), 'not readable'), to_char(i.total - tds, say)); end if;
  if pct is null or i.subtotal > 0 and abs(i.subtotal * pct / 100 - tds) > greatest(2, tds * 0.01) then off := off || format('TDS %s%%, the amounts work out to %s%%', coalesce(pct::text, '?'), to_char(tds / nullif(i.subtotal, 0) * 100, 'FM990.0#')); end if;
  if i.status = 'issued' and strpos(public._tds_fold(sg), public._tds_fold(i.invoice_no)) = 0 then off := off || format('it names the proforma %s, the tax invoice is %s', i.proforma_no, i.invoice_no); end if;
  if not public._cfs_tds_date_on(sg, i.invoice_date) then off := off || format('the invoice date is not %s', to_char(i.invoice_date, 'DD Mon YYYY')); end if;
  if not exists (select 1 from unnest(array[public._tds_letter_name(i.customer_name), public._tds_letter_name(c.legal_name), public._tds_letter_name(c.name)]) n
     where length(n) >= 4 and strpos(public._tds_fold(substring(t from 'COMPANY' || g || 'NAME(.*?)COMPANY' || g || 'PAN')), public._tds_fold(n)) > 0) then off := off || 'the company name is not this customer'::text; end if;
  if length(v_pan) = 10 and strpos(public._tds_fold(substring(t from 'COMPANY' || g || 'PAN(.*?)COMPANY' || g || 'TAN')), public._tds_fold(v_pan)) = 0 then off := off || 'the PAN is not this customer''s PAN'::text; end if;
  if cardinality(off) > 0 then
    return jsonb_build_object('ok', false, 'kind', 'mismatch', 'why', 'It does not match invoice ' || no || ': ' || array_to_string(off, '; ') || '. Ask the customer to correct it, or if it is right on the paper, upload a clearer PDF.'); end if;
  return jsonb_build_object('ok', true);
end $f$;

-- ---------- asked by the website before the file goes up. p_path = where the file will stand
create function public.cfs_tds_check(p_invoice uuid, p_path text, p_text text, p_how text, p_name text, p_page jsonb default null, p_admin_reason text default null) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); i public.cfs_invoices; c public.cfs_customers; v jsonb; v_marks jsonb; v_reason text := nullif(btrim(p_admin_reason), ''); v_us text; v_text text := left(p_text, 40000);
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.cfs_invoices where id = p_invoice and tenant_id = t and deleted_at is null and status <> 'cancelled';
  if not found then raise exception 'That invoice is not there.' using errcode = 'no_data_found'; end if;
  if p_path not like t || '/receipts/' || p_invoice || '/%' or p_how not in ('text', 'ocr') then raise exception 'The file was not read. Try again.' using errcode = 'check_violation'; end if;
  select * into c from public.cfs_customers where id = i.customer_id;
  v_us := public._tds_letter_name(coalesce((select value from public.cfs_config where tenant_id = t and key = 'legal_name'), 'FEDREX TERMINALS'));
  v_marks := jsonb_build_object('us', jsonb_build_array(v_us),
    'names', (select coalesce(jsonb_agg(distinct regexp_replace(upper(m), '[^A-Z0-9]+', '', 'g')), '[]') from unnest(array[public._tds_letter_name(i.customer_name), public._tds_letter_name(c.legal_name), public._tds_letter_name(c.name), i.customer_pan, c.pan, substr(i.customer_gstin, 3, 10)]) m where length(regexp_replace(m, '[^A-Za-z0-9]+', '', 'g')) >= 4),
    'nums', (select coalesce(jsonb_agg(distinct regexp_replace(upper(m), '[^A-Z0-9]+', '', 'g')), '[]') from unnest(array[i.invoice_no, i.proforma_no]) m where length(regexp_replace(m, '[^A-Za-z0-9]+', '', 'g')) >= 4));
  -- the rule of 4014 finds the date above "To, RKS" or "To, KINETIC": for us the same word is put before our name. Whose name it is, is looked at from v_us
  v := public._tds_letter_verdict(regexp_replace(v_text, '\m(TO)\M([^A-Za-z0-9]{0,12})((M/?S\.?\s*)?FEDREX)', '\1 KINETIC \3', 'i'), v_marks, p_page);
  if (v ->> 'ok')::boolean then v := v || public._cfs_tds_against(v ->> 'kind', v_text, i); end if;
  if not (v ->> 'ok')::boolean and v_reason is not null then
    if not public.is_admin() then raise exception 'Only an Admin can upload a file that is not passed as the TDS declaration.' using errcode = 'insufficient_privilege'; end if;
    if length(v_reason) < 5 then raise exception 'Say why this file is taken as the TDS declaration.' using errcode = 'check_violation'; end if;
    v := jsonb_build_object('ok', true, 'kind', 'admin', 'why', v ->> 'why');
  else v_reason := null; end if;
  insert into public.tds_letter_checks (tenant_id, path, file_name, invoice_id, how, ok, kind, why, admin_reason, words, page, checked_by, checked_by_name)
  values (t, p_path, left(p_name, 200), p_invoice, p_how, (v ->> 'ok')::boolean, v ->> 'kind', v ->> 'why', v_reason, left(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), 600), p_page, auth.uid(), (select name from public.profiles where id = auth.uid()));
  return v;
end $f$;

-- ---------- no other door: a payment takes a declaration only when that file passed for that invoice
do $x$ declare d text := pg_get_functiondef('public.cfs_receipt_before()'::regprocedure); a text; begin
  a := $a$    if new.tds_letter_path is distinct from old.tds_letter_path then new.tds_letter_at := now(); end if;$a$;
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3920: cfs_receipt_before is not as expected (1)'; end if;
  d := replace(d, a, $b$    if new.tds_letter_path is distinct from old.tds_letter_path then
      if not exists (select 1 from public.tds_letter_checks k where k.tenant_id = new.tenant_id and k.path = new.tds_letter_path and k.invoice_id = new.invoice_id and k.ok) then raise exception 'This file was not passed as the TDS declaration of this invoice.' using errcode = 'check_violation'; end if;
      new.tds_letter_at := now();
    end if;$b$);
  a := $a$  new.voided_at := null; new.void_reason := null;$a$;
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3920: cfs_receipt_before is not as expected (2)'; end if;
  execute replace(d, a, a || ' new.tds_letter_path := null; new.tds_letter_at := null; -- 3920: the declaration is added after it is checked');

  d := pg_get_functiondef('public.cfs_issue_invoice(uuid,text,date)'::regprocedure); a := $a$  v_no := coalesce(nullif(btrim(p_no), ''), inv.invoice_no);$a$;
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3920: cfs_issue_invoice is not as expected (1)'; end if;
  d := replace(d, a, $b$  -- 3920: another job order's TDS declaration is late. No Admin way round: the right declaration lets it go
  declare v_late text := (select string_agg(l.no || coalesce(' (' || l.jo_no || ')', '') || ' of ' || to_char(l.made_on, 'DD Mon'), ', ') from public._cfs_tds_late(t, inv.customer_id, inv.job_order_id) l); begin
    if v_late is not null then raise exception 'TDS declaration not received within 3 days of the tax invoice: %. The proforma can still be sent. This tax invoice can be made once the declaration is uploaded.', v_late using errcode = 'restrict_violation'; end if;
  end;
$b$ || a);
  a := $a$set status = 'issued', invoice_no$a$;
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3920: cfs_issue_invoice is not as expected (2)'; end if;
  execute replace(d, a, $b$set status = 'issued', issued_at = now(), invoice_no$b$);

  d := pg_get_functiondef('public.cfs_invoice_before()'::regprocedure); a := $a$or new.deleted_at is distinct from old.deleted_at) then$a$; -- the day it was made is not moved by hand
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3920: cfs_invoice_before is not as expected'; end if;
  execute replace(d, a, $b$or new.deleted_at is distinct from old.deleted_at or new.issued_at is distinct from old.issued_at) then$b$);
end $x$;

-- ---------- for the screens
-- every invoice with TDS cut and no declaration. due: the third day after the tax invoice, empty while it is a proforma
create function public.cfs_tds_pending() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); begin
  if not (public.cfs_ok(t, 'cfs.invoices.view') or public._cfs_is_approver()) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'no', case when i.status = 'draft' then coalesce(i.proforma_no, i.invoice_no) else i.invoice_no end, 'customer', i.customer_name, 'partner_code', i.partner_code, 'jo_no', j.jo_no, 'tds', o.tds, 'due', public._cfs_tds_made(i) + 3) order by public._cfs_tds_made(i) nulls last, i.invoice_no)
    from public._cfs_tds_open(t) o join public.cfs_invoices i on i.id = o.id left join public.cfs_job_orders j on j.id = i.job_order_id), '[]');
end $f$;
-- what holds the tax invoice of this proforma
create function public.cfs_tds_hold(p_invoice uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); begin
  if not (public.cfs_ok(t, 'cfs.invoices.view') or public._cfs_is_approver()) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(to_jsonb(l) order by l.made_on, l.no) from public.cfs_invoices i cross join lateral public._cfs_tds_late(t, i.customer_id, i.job_order_id) l where i.id = p_invoice and i.tenant_id = t and i.status = 'draft' and i.deleted_at is null), '[]');
end $f$;
-- what is printed on the format for the customer
create function public.cfs_tds_format(p_invoice uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); begin
  if not public.cfs_ok(t, 'cfs.invoices.view') then return null; end if;
  return (select jsonb_build_object('us', jsonb_build_object('name', coalesce((select value from public.cfs_config where tenant_id = t and key = 'legal_name'), 'FEDREX TERMINALS'), 'address', coalesce((select value from public.cfs_config where tenant_id = t and key = 'gst_address'), '')),
    'invoices', jsonb_build_array(jsonb_build_object('id', i.id, 'no', case when i.status = 'draft' then coalesce(i.proforma_no, i.invoice_no) else i.invoice_no end, 'date', i.invoice_date, 'customer', i.customer_name, 'pan', coalesce(nullif(i.customer_pan, ''), nullif(c.pan, ''), substr(i.customer_gstin, 3, 10)),
      'currency', 'INR', 'net', i.subtotal, 'total', i.total, 'tds', r.tds, 'rate', case when r.tds > 0 and i.subtotal > 0 then round(r.tds / i.subtotal * 100, 1) end)))
    from public.cfs_invoices i left join public.cfs_customers c on c.id = i.customer_id left join lateral (select sum(tds_amount) tds from public.cfs_receipts x where x.invoice_id = i.id and x.voided_at is null and x.tds_amount > 0) r on true
   where i.id = p_invoice and i.tenant_id = t and i.deleted_at is null);
end $f$;
revoke all on function public._cfs_tds_amounts(text), public._cfs_tds_near(numeric[], numeric, numeric), public._cfs_tds_date_on(text, date), public._cfs_tds_made(public.cfs_invoices), public._cfs_tds_open(uuid), public._cfs_tds_late(uuid, uuid, uuid),
  public._cfs_tds_against(text, text, public.cfs_invoices), public.cfs_tds_check(uuid, text, text, text, text, jsonb, text), public.cfs_tds_pending(), public.cfs_tds_hold(uuid), public.cfs_tds_format(uuid) from public, anon, authenticated;
grant execute on function public.cfs_tds_check(uuid, text, text, text, text, jsonb, text), public.cfs_tds_pending(), public.cfs_tds_hold(uuid), public.cfs_tds_format(uuid) to authenticated;
insert into public._functions_before (migration, signature, body) values (3920, '(done)', '');
notify pgrst, 'reload schema';
