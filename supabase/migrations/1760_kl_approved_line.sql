-- 1760 (Kinetic, 19 Dec 2026, change 8 "Approved by system" line; NOT applied): the line for Kinetic mails.
--
-- His approved words: line only on mails with a document that passed a system check, naming what it was checked against
-- (... tax invoice vs proforma+receipts, DO letter after payment+TDS). Failed check = no line. Plain mails no line.
-- RKS built it for RKS (1580: system_check_line answers RKS only). This adds Kinetic, changing nothing for RKS:
-- 1) Tax Invoice (invoices): Kinetic gets the same rule as RKS (made in the ERP from its proforma, TDS check holds nothing back).
-- 2) DO letter (new branch, p_table 'bookings', Kinetic NVOCC only): line when the booking's newest DO (kl_delivery_orders, not voided)
--    was issued by the system rule, not by an Admin release override, the release check (kl_release_problem: payment) finds nothing,
--    and no TDS letter is waited on (tds_letter_pending). A DO released by an Admin override gets no line (not a system check).
-- The ff_doc_files branch (HBL draft vs SI) stays RKS only, as 1580 left it.
-- Edits the live function text by find and replace and stops if the text is not as expected. Undo: 1760_undo.sql.
begin;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.system_check_line(text,uuid)'::regprocedure);
  if position('1760' in d) > 0 then raise notice '1760: already applied'; return; end if;
  if position($a$  if v_t is null or not public.is_rks_tenant(v_t) then return jsonb_build_object('line', null); end if;$a$ in d) = 0
     or position($b$  elsif p_table = 'ff_doc_files' then
    return public._hbl_draft_check(v_t, p_id);$b$ in d) = 0 then
    raise exception '1760: system_check_line text not as expected (1580); nothing changed';
  end if;
  n := replace(d,
    $a$  if v_t is null or not public.is_rks_tenant(v_t) then return jsonb_build_object('line', null); end if;$a$,
    $a$  -- 1760: Kinetic too (tax invoices and NVOCC DO letters)
  if v_t is null or not (public.is_rks_tenant(v_t) or public.kl_tenant(v_t)) then return jsonb_build_object('line', null); end if;$a$);
  n := replace(n,
    $b$  elsif p_table = 'ff_doc_files' then
    return public._hbl_draft_check(v_t, p_id);$b$,
    $b$  elsif p_table = 'ff_doc_files' then
    if not public.is_rks_tenant(v_t) then return jsonb_build_object('line', null); end if; -- 1760: HBL draft line stays RKS only
    return public._hbl_draft_check(v_t, p_id);
  elsif p_table = 'bookings' then
    -- 1760: Kinetic NVOCC DO letter, after the payment and TDS checks
    declare o public.kl_delivery_orders%rowtype; v_p text;
    begin
      if not public.kl_tenant(v_t) or not exists (select 1 from public.bookings b where b.id = p_id and b.tenant_id = v_t) then
        return jsonb_build_object('line', null);
      end if;
      select * into o from public.kl_delivery_orders where booking_id = p_id and tenant_id = v_t and voided_at is null and issued_at is not null
       order by issued_at desc limit 1;
      if not found then return jsonb_build_object('line', null); end if;
      if coalesce(o.released_by_override, false) then
        return jsonb_build_object('line', null, 'failed', 'The DO was released by an Admin override, not by the payment check.');
      end if;
      v_p := public.kl_release_problem(p_id);
      if v_p is not null then return jsonb_build_object('line', null, 'failed', v_p); end if;
      if public.tds_letter_pending(null, p_id) then return jsonb_build_object('line', null, 'failed', 'Waiting for the TDS letter.'); end if;
      return jsonb_build_object('line', 'Approved by system: DO ' || coalesce(nullif(trim(o.do_no), ''), '') || case when nullif(trim(o.do_no), '') is null then 'issued' else ' issued' end
        || ' after the payment and TDS checks.');
    end;$b$);
  execute n;
end $m$;

commit;
