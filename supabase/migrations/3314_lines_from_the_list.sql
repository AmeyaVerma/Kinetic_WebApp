-- 3314 (audit F133, F134, F145). RKS proformas.
-- F133: a new line must be a charge from the Invoice items list, so its SAC comes from there. A typed name that is in the list is linked to it; a name that is not is
--   refused, unless the draft already had it. No SAC code is chosen or changed here.
-- F134: the check before approval names the charges with no Zoho item; the item picker asks the same question.
-- F145: a proforma sent with something to put right needs a sentence on why.
create or replace function public._rks_item_named(p_tenant uuid, p_name text) returns uuid language sql stable security definer set search_path to 'public' as $$
  select i.id from public.invoice_items i where i.tenant_id = p_tenant and i.active and upper(btrim(regexp_replace(i.name, '\s+', ' ', 'g'))) = upper(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')))
   order by i.sac_hsn is null, i.created_at, i.id limit 1 $$;
revoke all on function public._rks_item_named(uuid, text) from public, anon, authenticated;

-- p_items: the charge each name came from, in the same order (a renamed line still goes to Zoho as its own charge)
create or replace function public.rks_no_zoho_item(p_names text[], p_items uuid[] default null) returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(distinct q.n), '{}') from unnest(p_names[1:300], p_items[1:300]) q(n, item)
   where public.is_rks_tenant(public.auth_tenant_id()) and public.is_staff() and nullif(btrim(q.n), '') is not null
     and not exists (select 1 from public.invoice_items x where x.id = q.item and x.tenant_id = public.auth_tenant_id() and x.zoho_item_id_rks is not null)
     and public._zoho_item_by_name(public.auth_tenant_id(), q.n) is null $$;
revoke all on function public.rks_no_zoho_item(text[], uuid[]) from public, anon;
grant execute on function public.rks_no_zoho_item(text[], uuid[]) to authenticated;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.save_invoice(jsonb)', $a$v_no text; v_sent text;$a$, $b$v_no text; v_had text[] := '{}'; v_sent text;$b$],
    array['public.save_invoice(jsonb)', $a$    delete from public.invoice_lines where invoice_id = v_id;
$a$, $b$    select coalesce(array_agg(upper(btrim(l.particulars))), '{}') into v_had from public.invoice_lines l where l.invoice_id = v_id and l.item_id is null;
    delete from public.invoice_lines where invoice_id = v_id;
$b$],
    array['public.save_invoice(jsonb)', $a$    amt := round(q * r * fct, 2);
$a$, $b$    if v_kind = 'Proforma' and public.is_rks_tenant(v_ten) then -- 3314: also a charge renamed on the line to another charge of the list takes that one's SAC
      if upper(btrim(coalesce(ln ->> 'particulars', ''))) is distinct from upper(btrim(coalesce(it.name, ''))) and public._rks_item_named(v_ten, ln ->> 'particulars') is not null then
        select * into it from public.invoice_items where id = public._rks_item_named(v_ten, ln ->> 'particulars');
      end if;
      if it.id is null and not (upper(btrim(coalesce(ln ->> 'particulars', ''))) = any (v_had)) then
        raise exception 'Line %: "%" is not in the Invoice items list. Pick the charge from the list, or add it to the list first.', i, coalesce(nullif(btrim(ln ->> 'particulars'), ''), 'no name') using errcode = 'restrict_violation';
      end if;
    end if;
    amt := round(q * r * fct, 2);
$b$],
    array['public.invoice_check(uuid)', $a$jsonb_build_object('level', 'check', 'topic', 'GST', 'text', format('No SAC code on %s.', v_list))$a$,
      $b$jsonb_build_object('level', case when public.is_rks_tenant(i.tenant_id) and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and nullif(trim(l.sac_code), '') is null and l.gst_rate > 0) then 'fix' else 'check' end, 'topic', 'GST', 'text', format('No SAC code on %s.', v_list))$b$],
    array['public.invoice_check(uuid)', $a$  return jsonb_build_object('faults',$a$, $b$  /* 9. 3314: charges Zoho does not have */
  if public.is_rks_tenant(i.tenant_id) and i.type = 'AR' and i.zoho_invoice_id is null then
    select string_agg(distinct l.particulars, ', ') into v_list from public.invoice_lines l where l.invoice_id = i.id
       and not exists (select 1 from public.invoice_items x where x.id = l.item_id and x.zoho_item_id_rks is not null) and public._zoho_item_by_name(i.tenant_id, l.particulars) is null;
    if v_list is not null then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Zoho', 'text', format('No Zoho item for %s. Add an item with the same name in Zoho Books, or it cannot be linked later.', v_list));
    else v_ok := v_ok || 'Zoho items'::text; end if;
  end if;
  return jsonb_build_object('faults',$b$],
    array['public.rks_invoice_approval_send(uuid,text,text)', $a$  v_fp := public._rks_appr_fingerprint(i.id);
$a$, $b$  -- 3314: sent although something does not match: say why, so the approvers read it
  if public.is_rks_tenant(i.tenant_id) and length(btrim(coalesce(p_note, ''))) < 10
     and exists (select 1 from jsonb_array_elements(public.invoice_check(i.id) -> 'faults') z where z ->> 'topic' <> 'Zoho') then
    raise exception 'Something does not match the booking. Write why it is right (10 letters or more), or correct it first.' using errcode = 'restrict_violation';
  end if;
  v_fp := public._rks_appr_fingerprint(i.id);
$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3314: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
