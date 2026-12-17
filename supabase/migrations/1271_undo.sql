-- 1271 undo: save_invoice takes the line name and GST % from the Invoice Items master again, and the party's GST treatment no longer sets the tax type. Invoices already saved keep what they have.
create function pg_temp.u1271_swap(p_old text, p_new text) returns void language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef('public.save_invoice(jsonb)'::regprocedure);
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '1271 undo: save_invoice has % copies of [%], expected 1. Nothing was changed.', n, p_old; end if;
  execute replace(d, p_old, p_new);
end $$;

select pg_temp.u1271_swap(
$o$    if nullif(ln ->> 'gst_rate', '') is not null and ((ln ->> 'gst_rate')::numeric < 0 or (ln ->> 'gst_rate')::numeric > 100) then
      raise exception 'Line %: GST %% must be from 0 to 100.', i using errcode = 'restrict_violation';
    end if;
    -- 1271: the GST rate typed on this invoice line wins; the Invoice Items master is only the starting value
    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(round(nullif(ln ->> 'gst_rate', '')::numeric, 2), case when party.gst_treatment in ('business_sez', 'sez_developer') then 0 end, it.gst_rate, 18) end;$o$,
$n$    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(it.gst_rate, 18) end;$n$);

select pg_temp.u1271_swap(
$o$coalesce(nullif(trim(ln ->> 'particulars'), ''), it.name, 'Item')$o$,
$n$coalesce(it.name, nullif(trim(ln ->> 'particulars'), ''), 'Item')$n$);

select pg_temp.u1271_swap(
$o$  if (v_code is null and coalesce(party.country, '') !~* '^(india|in|ind)?$' and v_gstin is null) or party.gst_treatment = 'overseas' then$o$,
$n$  if v_code is null and coalesce(party.country, '') !~* '^(india|in|ind)?$' and v_gstin is null then$n$);

select pg_temp.u1271_swap(
$o$    v_treat := case when party.gst_treatment in ('business_sez', 'sez_developer', 'deemed_export') then 'IGST' when v_code = coalesce(cs.state_code, '27') then 'CGST_SGST' else 'IGST' end;$o$,
$n$    v_treat := case when v_code = coalesce(cs.state_code, '27') then 'CGST_SGST' else 'IGST' end;$n$);
