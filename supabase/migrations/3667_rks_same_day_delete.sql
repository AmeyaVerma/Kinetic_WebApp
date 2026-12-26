-- A second run stops here and changes nothing; 3667_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3667 and signature = '(done)') then raise exception '3667 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3667 RKS Tax Invoice: Delete only on the day it was made (India time, counted from the moment the Tax Invoice was made, not from its typed date) and only when it was never sent (D6).
-- Sent = a mail or WhatsApp of it (send_log), on the customer's portal, in Zoho (as before), or its step "invoice to customer" ticked by a person after it was made. Sends of the proforma before
-- that moment do not count. Opening or printing the PDF does not count by itself, so the Admin ticks that it did not go to the customer in any other way. Nobody passes these rules.
-- Debit and credit notes keep their rules. RKS only: this Delete refuses every other company, as before.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

create or replace function public._rks_tax_invoice_kept_why(p_id uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_made timestamptz; s record; v_note constant text := ' Make a Credit Note instead.';
begin
  select * into i from public.invoices where id = p_id;
  if not found or i.doc_kind is distinct from 'Tax Invoice' or i.locked_at is null or not public.is_rks_tenant(i.tenant_id) then return null; end if;
  v_made := coalesce(i.tax_invoice_at, i.locked_at);
  if (v_made at time zone 'Asia/Kolkata')::date <> (now() at time zone 'Asia/Kolkata')::date then
    return format('This Tax Invoice was made on %s. It can be deleted only on the day it was made.', to_char(v_made at time zone 'Asia/Kolkata', 'DD Mon YYYY')) || v_note;
  end if;
  select l.channel, l.sent_to, l.created_at into s from public.send_log l where l.tenant_id = i.tenant_id and l.table_name = 'invoices' and l.record_id = i.id and l.created_at >= v_made order by l.created_at limit 1;
  if found then
    return format('This Tax Invoice was sent by %s%s at %s.', case when s.channel = 'whatsapp' then 'WhatsApp' else 'mail' end, coalesce(' to ' || nullif(btrim(s.sent_to), ''), ''), to_char(s.created_at at time zone 'Asia/Kolkata', 'HH24:MI')) || v_note;
  end if;
  if coalesce(i.published_to_portal, false) then return 'The customer can see this Tax Invoice on the portal.' || v_note; end if;
  -- a tick by the ERP itself has no person on it
  select k.ticked_by_name into s from public.ff_lifecycle_ticks k join public.lifecycle_steps d on d.id = k.step_id
   where k.ff_shipment_id = i.ff_shipment_id and k.unticked_at is null and not coalesce(k.skipped, false) and k.ticked_by is not null and k.ticked_at >= v_made
     and (d.code in ('imp_cust_freight_inv', 'exp_freight_invoice') and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ilike '%freight%')
       or d.code in ('imp_cust_local_inv', 'exp_local_invoice') and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars not ilike '%freight%')) limit 1;
  if found then return format('%s marked the invoice as sent to the customer on the Lifecycle.', coalesce(s.ticked_by_name, 'Somebody')) || v_note; end if;
  return null;
end $$;
revoke all on function public._rks_tax_invoice_kept_why(uuid) from public, anon, authenticated;

select pg_temp.swap(3667, 'public._rks_invoice_delete_blocker(uuid)', $a$  if public.period_is_closed(inv.tenant_id,$a$, $b$  v_notes := public._rks_tax_invoice_kept_why(inv.id); -- 3667: only the same day, and never sent
  if v_notes is not null then return v_notes; end if;
  if public.period_is_closed(inv.tenant_id,$b$);
select pg_temp.swap(3667, 'public.rks_invoice_delete_preview(uuid)', $a$    'has_party', inv.party_id is not null,$a$, $b$    'has_party', inv.party_id is not null,
    'ask_not_sent', inv.doc_kind = 'Tax Invoice' and inv.locked_at is not null,
    'credit_note', inv.doc_kind = 'Tax Invoice' and inv.locked_at is not null and public._rks_tax_invoice_kept_why(inv.id) is not null,$b$);
-- one more answer: the Admin says it did not go to the customer in any other way
select pg_temp.swaps(3667, 'public.rks_admin_delete_invoice(uuid,text,text)',
  $a$p_payments text DEFAULT 'void'::text)$a$, $b$p_payments text DEFAULT 'void'::text, p_not_sent boolean DEFAULT false)$b$,
  $a$  if p_payments = 'credit' and inv.party_id is null$a$, $b$  if inv.doc_kind = 'Tax Invoice' and inv.locked_at is not null and not coalesce(p_not_sent, false) then
    raise exception 'Tick that this Tax Invoice was not sent to the customer in any other way. If it was, make a Credit Note instead.' using errcode = 'restrict_violation';
  end if;
  if p_payments = 'credit' and inv.party_id is null$b$,
  $a$    'invoice', to_jsonb(inv),$a$, $b$    'invoice', to_jsonb(inv), 'said_not_sent', coalesce(p_not_sent, false),$b$);
drop function public.rks_admin_delete_invoice(uuid, text, text);
revoke all on function public.rks_admin_delete_invoice(uuid, text, text, boolean) from public, anon;
grant execute on function public.rks_admin_delete_invoice(uuid, text, text, boolean) to authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (3667, '(done)', 'select 1');
notify pgrst, 'reload schema';
