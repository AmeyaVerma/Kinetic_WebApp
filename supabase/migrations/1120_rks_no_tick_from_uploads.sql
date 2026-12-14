-- 1120 (Part B, final decisions 14 Dec, Siddharth): no lifecycle step ticks itself because a file was uploaded.
-- His words: "dont do it for like uploading things maybe for automated things like zoho push and everything".
-- Reason: a document can be uploaded a day later than the step really happened.
--
-- Today ff_doc_step_date_trg (0502, patched by 0540 and 1014) ticks these steps when their files are uploaded:
--   imp_si_draft, imp_bl_draft ("MBL and HBL draft received"), imp_bl_confirm ("MBL and HBL confirmation received from customer"),
--   imp_arrival_notice, imp_do_received and the line invoice steps.
-- This turns that tick off. Everything else the trigger does stays: an upload still fills an EMPTY step date (so the step shows a date),
-- and nothing already ticked is touched. Ticks from automated actions stay (booking created, invoices pushed / paid, container dates).
--
-- How: reads today's text of the function, swaps the one condition, and stops the whole file if the text is not as expected.
begin;
do $$
declare d text := pg_get_functiondef('public.ff_doc_step_date_trg'::regproc); n text;
  o text := 'if v_date <= v_today and r.code = any (array[''imp_si_draft''';
begin
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then
    raise exception '1120: ff_doc_step_date_trg does not hold the expected tick condition exactly once';
  end if;
  n := replace(d, o, 'if false and v_date <= v_today and r.code = any (array[''imp_si_draft''');
  execute n;
end $$;
commit;
