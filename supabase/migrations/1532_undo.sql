-- Undo 1532: back to the 1530 block and 1611's own rks_tax_invoice_check text.
do $do$
declare v_def text;
begin
  select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) into v_def;
  if position('-- 1532:' in v_def) > 0 then
    v_def := regexp_replace(v_def, '    -- 1532: on RKS.*?\n    end;', $r$    declare v_dm jsonb := public._ff_docs_missing(inv.ff_shipment_id, inv.party_id);
    begin
      if v_dm is not null and jsonb_array_length(v_dm -> 'missing') > 0 then
        raise exception 'Missing: %. The proforma stays as it is; the Tax Invoice can be created once these are in.',
          (select string_agg(x, ', ') from jsonb_array_elements_text(v_dm -> 'missing') x) using errcode = 'restrict_violation';
      end if;
    end;$r$, 's');
    execute v_def;
  end if;
  select pg_get_functiondef('public.rks_tax_invoice_check(uuid)'::regprocedure) into v_def;
  execute replace(v_def, $o$ where x <> 'TDS letter'; -- 1532: 1611 asks for it as the TDS declaration$o$, ';');
end $do$;
