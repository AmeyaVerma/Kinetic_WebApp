-- 1275 (Siddharth, 17 Dec): "remove need for IEC and GSTIN when creating a booking, make the GSTIN only needed before creating an
-- invoice. You can send warnings about pending IEC and GSTIN and other details in parties and show who's details are missing".
--
--   1. A booking no longer needs the booking party's IEC and GSTIN (or, abroad, its tax ID). The check is taken out of the two places
--      that made it: the new-booking guard (guard_ff_new_booking) and booking reuse (_booking_reuse_apply). Everything else in both
--      stays as it is (blacklist, overdue note, ports, commodity ...). Both follow the RKS rules switch, as before.
--      The old Admin waiver (iec_gstin_waiver, waive_iec_gstin) is left in the database but no longer needed.
--   2. A GSTIN is needed when an invoice is made, at RKS only (is_rks_tenant): a new proforma, a proforma moved to another party, and
--      the step from proforma to Tax Invoice. Not blocked: a party with a GSTIN, an Overseas party (GST treatment Overseas, or a
--      country outside India when no treatment is set), and a party an Admin or Finance has confirmed has no GSTIN (GST treatment
--      Unregistered Business or Consumer, confirmed: parties.gst_none_confirmed_at). The 187 RKS parties that 1268 marked
--      Unregistered automatically are NOT counted as confirmed, because nobody chose that for them.
--      Credit and debit notes are not checked (they follow a Tax Invoice that already exists).
--   3. parties.gst_none_confirmed_at / gst_none_confirmed_by: set when someone signed in picks Unregistered Business or Consumer as the
--      party's GST treatment, or presses "Confirm no GSTIN" on the party. Cleared when the treatment changes to anything else.
-- No existing row is changed: two new empty columns, two triggers, two function bodies edited in place.
-- Undo: 1275_undo.sql. Proof: 1275_proof.sql.

-- 3. The columns
alter table public.parties add column if not exists gst_none_confirmed_at timestamptz;
alter table public.parties add column if not exists gst_none_confirmed_by text;
comment on column public.parties.gst_none_confirmed_at is 'Someone confirmed this party has no GSTIN (Unregistered Business or Consumer). An invoice then needs no GSTIN. 1275.';

create or replace function public.parties_gst_none_confirm() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if auth.uid() is null then return new; end if; -- imports, Zoho sync and other system writes leave it alone
  if new.gst_treatment is null or new.gst_treatment not in ('business_none', 'consumer') then
    new.gst_none_confirmed_at := null; new.gst_none_confirmed_by := null;
    return new;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if tg_op = 'UPDATE' and new.gst_treatment is distinct from old.gst_treatment then
    -- picking Unregistered Business or Consumer by hand is the confirmation
    new.gst_none_confirmed_at := now(); new.gst_none_confirmed_by := coalesce(v_me, 'Staff');
  elsif new.gst_none_confirmed_at is not null and (tg_op = 'INSERT' or old.gst_none_confirmed_at is null) then
    -- the Confirm no GSTIN button
    new.gst_none_confirmed_at := now(); new.gst_none_confirmed_by := coalesce(v_me, 'Staff');
  elsif tg_op = 'UPDATE' and new.gst_none_confirmed_at is not null then
    new.gst_none_confirmed_at := old.gst_none_confirmed_at; new.gst_none_confirmed_by := old.gst_none_confirmed_by;
  end if;
  return new;
end $$;
drop trigger if exists parties_gst_none_confirm on public.parties;
create trigger parties_gst_none_confirm before insert or update on public.parties
  for each row execute function public.parties_gst_none_confirm();

-- 2a. The rule, in one place: null = fine, else the message to show
create or replace function public.party_gstin_gap(p_party uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare p public.parties%rowtype; v_name text; v_label text;
begin
  select * into p from public.parties where id = p_party;
  if not found then return null; end if;
  if coalesce(trim(p.gstin), '') <> '' then return null; end if;
  if p.gst_treatment = 'overseas' then return null; end if;
  if p.gst_treatment is null and coalesce(trim(p.country), '') <> '' and p.country !~* '^(india|in|ind|bharat)$' then return null; end if;
  if p.gst_treatment in ('business_none', 'consumer') and p.gst_none_confirmed_at is not null then return null; end if;
  v_name := coalesce(nullif(trim(p.display_name), ''), p.legal_name);
  v_label := case p.gst_treatment
    when 'business_gst' then 'Registered Business - Regular' when 'business_registered_composition' then 'Registered Business - Composition'
    when 'business_sez' then 'Special Economic Zone' when 'deemed_export' then 'Deemed Export' when 'tax_deductor' then 'Tax Deductor'
    when 'sez_developer' then 'SEZ Developer' when 'input_service_distributor' then 'Input Service Distributor' end;
  if v_label is not null then
    return format('%s is set as %s but has no GSTIN. Add the GSTIN in Parties before making this invoice.', v_name, v_label);
  end if;
  return format('%s has no GSTIN. Add it in Parties before making this invoice. If %s is not registered for GST, open the party and press Confirm no GSTIN under GST treatment.', v_name, v_name);
end $$;
grant execute on function public.party_gstin_gap(uuid) to authenticated;

-- 2b. The invoice check
create or replace function public.guard_invoice_party_gstin() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_gap text;
begin
  if not coalesce(new.made_in_erp, false) or new.party_id is null then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' then
    if new.doc_kind is distinct from 'Proforma' then return new; end if;
  elsif new.doc_kind = 'Proforma' and new.party_id is distinct from old.party_id then
    null;
  elsif new.doc_kind = 'Tax Invoice' and old.doc_kind = 'Proforma' then
    null;
  else
    return new;
  end if;
  v_gap := public.party_gstin_gap(new.party_id);
  if v_gap is not null then raise exception '%', v_gap using errcode = 'restrict_violation'; end if;
  -- the proforma keeps the GSTIN it was saved with: one added on the party later needs one more save of the proforma
  if tg_op = 'UPDATE' and new.doc_kind = 'Tax Invoice' and coalesce(trim(new.party_gstin), '') = ''
     and exists (select 1 from public.parties p where p.id = new.party_id and coalesce(trim(p.gstin), '') <> '') then
    raise exception 'The GSTIN was added to the party after this proforma was saved. Open the proforma, press Save once, then create the Tax Invoice.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists ab_guard_invoice_party_gstin on public.invoices;
create trigger ab_guard_invoice_party_gstin before insert or update on public.invoices
  for each row execute function public.guard_invoice_party_gstin();

-- 1. Take the IEC / GSTIN check out of the booking guard and booking reuse (edited in place, so nothing else in them changes)
do $do$
declare
  f regprocedure; v_def text; s int; e int; n int := 0;
  v_start constant text := 'if coalesce(trim(v_party.iec_gstin_waiver), '''') = ''''';
  v_end constant text := E'with a reason.'' using errcode = ''restrict_violation'';\n        end if;\n      end if;\n';
  v_mark constant text := E'-- 1275: no IEC / GSTIN check on a booking any more (GSTIN is checked when an invoice is made)\n';
begin
  foreach f in array array['public.guard_ff_new_booking()'::regprocedure,
                           'public._booking_reuse_apply(uuid,jsonb,text,text,timestamptz,uuid,boolean)'::regprocedure] loop
    v_def := pg_get_functiondef(f);
    s := strpos(v_def, v_start);
    if s = 0 then
      if strpos(v_def, '-- 1275:') > 0 then continue; end if; -- already done
      raise exception '1275: the IEC / GSTIN check was not found in %', f;
    end if;
    e := strpos(substr(v_def, s), v_end);
    if e = 0 then raise exception '1275: the end of the IEC / GSTIN check was not found in %', f; end if;
    e := s + e - 1 + length(v_end);
    execute left(v_def, s - 1) || v_mark || substr(v_def, e);
    n := n + 1;
  end loop;
  raise notice '1275: IEC / GSTIN check taken out of % function(s)', n;
end $do$;
