-- 0566 (bug 40): a TEST booking's proforma / note takes a TEST- number from its own counter, never the next real PF2627-xxxx.
begin;
do $do$
declare def text; a text; b text;
begin
  a := $a$      v_n := public.next_document_number('rks_' || lower(v_pre), v_fy);
      v_no := v_pre || v_fy || '-' || lpad(v_n::text, 4, '0');$a$;
  b := $b$      if coalesce((select s.is_test from public.ff_shipments s where s.id = v_ff), false) then
        v_n := public.next_document_number('rks_test_' || lower(v_pre), v_fy);
        v_no := 'TEST-' || v_pre || v_fy || '-' || lpad(v_n::text, 4, '0');
      else
        v_n := public.next_document_number('rks_' || lower(v_pre), v_fy);
        v_no := v_pre || v_fy || '-' || lpad(v_n::text, 4, '0');
      end if;$b$;
  def := pg_get_functiondef('public.save_invoice(jsonb)'::regprocedure);
  if position(a in def) = 0 then raise exception 'save_invoice numbering text not found'; end if;
  execute replace(def, a, b);
end $do$;
commit;
