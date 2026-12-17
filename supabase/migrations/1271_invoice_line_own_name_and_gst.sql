-- 1271: per-invoice item name and GST % (Siddharth, 17 Dec: "in all invoicing sections, add option to edit the item name (wont be changed
-- in the items master, only in that invoice), and the IGST, CGST, SGST% should be editable too. Master values wont be edited, edits will be
-- valid only for that invoice.")
--
-- Before this, save_invoice always took the line's name and GST % from the Invoice Items master (it.name, it.gst_rate), whatever the
-- screen sent. After this it keeps what the invoice screen sends for that line, and falls back to the master only when the line has none:
--   name    = the typed name, else the master's name, else 'Item'
--   GST %   = the typed rate (0 to 100), else the master's rate, else 18. IGST % = that rate; CGST % = SGST % = half of it (unchanged rule).
-- The Invoice Items master is never written. A USD (zero-rated) invoice still carries no GST. Purchase invoices already keep the typed name.
-- Also (Siddharth, 17 Dec: "please make sure the GST treatment affects invoicing accordingly for the respective customers"): the bill-to
-- party's GST treatment (parties.gst_treatment, SQL 1268) now sets the invoice's tax type:
--   overseas                                  -> zero-rated export (no GST), whatever the address says
--   business_sez, sez_developer                -> IGST only (never CGST + SGST); a line with no typed rate starts at 0% (zero-rated, LUT)
--   deemed_export                              -> IGST only
--   all others (regular, composition, unregistered, consumer, tax deductor, ISD) -> the usual rule: Maharashtra = CGST + SGST, else IGST
-- The rate typed on a line still wins.
-- Covers every editor that saves through save_invoice: sales/proforma, tax invoice, credit note and debit note, RKS and Kinetic.
--
-- How: reads today's live text of save_invoice with pg_get_functiondef, checks each old text is there exactly once, swaps it and
-- re-creates the function (owner, grants, security definer and search_path are kept). If the text has drifted, the file stops and
-- nothing changes. Proof: 1271_proof.sql. Undo: 1271_undo.sql. No table, column or data change.

create function pg_temp.s1271_swap(p_old text, p_new text) returns void language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef('public.save_invoice(jsonb)'::regprocedure);
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '1271: save_invoice has % copies of [%], expected 1. Nothing was changed.', n, p_old; end if;
  execute replace(d, p_old, p_new);
end $$;

-- 1. the line's GST %: the typed rate wins over the master's
select pg_temp.s1271_swap(
$o$    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(it.gst_rate, 18) end;$o$,
$n$    if nullif(ln ->> 'gst_rate', '') is not null and ((ln ->> 'gst_rate')::numeric < 0 or (ln ->> 'gst_rate')::numeric > 100) then
      raise exception 'Line %: GST %% must be from 0 to 100.', i using errcode = 'restrict_violation';
    end if;
    -- 1271: the GST rate typed on this invoice line wins; the Invoice Items master is only the starting value
    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(round(nullif(ln ->> 'gst_rate', '')::numeric, 2), case when party.gst_treatment in ('business_sez', 'sez_developer') then 0 end, it.gst_rate, 18) end;$n$);

-- 2. the line's name: the typed name wins over the master's
select pg_temp.s1271_swap(
$o$coalesce(it.name, nullif(trim(ln ->> 'particulars'), ''), 'Item')$o$,
$n$coalesce(nullif(trim(ln ->> 'particulars'), ''), it.name, 'Item')$n$);

-- 3. overseas treatment: zero-rated export even when the party has an Indian state or a blank country
select pg_temp.s1271_swap(
$o$  if v_code is null and coalesce(party.country, '') !~* '^(india|in|ind)?$' and v_gstin is null then$o$,
$n$  if (v_code is null and coalesce(party.country, '') !~* '^(india|in|ind)?$' and v_gstin is null) or party.gst_treatment = 'overseas' then$n$);

-- 4. SEZ unit, SEZ developer and deemed export: IGST only
select pg_temp.s1271_swap(
$o$    v_treat := case when v_code = coalesce(cs.state_code, '27') then 'CGST_SGST' else 'IGST' end;$o$,
$n$    v_treat := case when party.gst_treatment in ('business_sez', 'sez_developer', 'deemed_export') then 'IGST' when v_code = coalesce(cs.state_code, '27') then 'CGST_SGST' else 'IGST' end;$n$);
