-- 4029 (package 063, 29 Dec 2026): the approvers' check of a proforma (invoice_check).
--  * It names an invoice date in the future, or more than 30 days before the invoice was saved, and a line without a rate. RKS and Kinetic; nothing is refused.
--  * With a date in the future the exchange rate was not compared at all. It is now compared with the latest rate.
--  * "82.5" was written as "83": '#' after the point is not a digit for to_char. Only the words change, in seven functions; every comparison was exact already.
-- Undo: 4029_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4029) then raise exception '4029 has already been run. Nothing was changed.'; end if; end $g$;
do $x$ declare s text; d text; o text; r text[]; begin
  foreach s in array array['public.invoice_check(uuid)', 'public._line_charge_notes(uuid,text,jsonb,uuid,uuid,uuid,timestamptz,boolean)', 'public._purchase_buy_note(uuid)', 'public.guard_ff_net_gross()',
                           'public.guard_kl_booking_values()', 'public.kl_weight_problem(uuid)', 'public.lc_for_invoice(uuid,uuid,uuid,date,uuid,jsonb)'] loop
    d := pg_get_functiondef(s::regprocedure); o := d;
    insert into public._functions_before (migration, signature, body) values (4029, s, d);
    d := replace(replace(d, '0.###''', '0.999'''), '0.##''', '0.99''');
    if d = o then raise exception '4029: % has changed: no number format found in it', s; end if;
    if s = 'public.invoice_check(uuid)' then
      if (length(d) - length(replace(d, 'coalesce(i.invoice_date, current_date)', ''))) / length('coalesce(i.invoice_date, current_date)') <> 3 then raise exception '4029: invoice_check has changed near the exchange rate'; end if;
      d := replace(d, 'coalesce(i.invoice_date, current_date)', 'least(coalesce(i.invoice_date, current_date), (now() at time zone ''Asia/Kolkata'')::date)');
      if (length(d) - length(replace(d, '  /* 6. GST */', ''))) / length('  /* 6. GST */') <> 1 then raise exception '4029: invoice_check has changed near: 6. GST'; end if;
      d := replace(d, '  /* 6. GST */', '  /* 5b. 4029: the invoice date, and lines without a rate */
  if public.ff_rules_tenant(i.tenant_id) then
    if i.locked_at is null and i.invoice_date > (now() at time zone ''Asia/Kolkata'')::date then v_f := v_f || jsonb_build_object(''level'', ''fix'', ''topic'', ''Invoice date'', ''text'', format(''The invoice date is %s, which is in the future.'', to_char(i.invoice_date, ''DD Mon YYYY'')));
    elsif i.locked_at is null and i.invoice_date < (coalesce(i.saved_at, i.created_at) at time zone ''Asia/Kolkata'')::date - 30 then v_f := v_f || jsonb_build_object(''level'', ''check'', ''topic'', ''Invoice date'', ''text'', format(''The invoice date is %s, %s days before it was saved.'', to_char(i.invoice_date, ''DD Mon YYYY''), (coalesce(i.saved_at, i.created_at) at time zone ''Asia/Kolkata'')::date - i.invoice_date)); end if;
    select string_agg(l.particulars, '', '' order by l.line_no) into v_list from public.invoice_lines l where l.invoice_id = i.id and coalesce(l.rate, 0) = 0;
    if v_list is not null then v_f := v_f || jsonb_build_object(''level'', ''check'', ''topic'', ''Rate'', ''text'', format(''No rate on %s.'', v_list)); end if;
  end if;

  /* 6. GST */');
    end if;
    execute d;
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4029, '(done)', 'select 1');
notify pgrst, 'reload schema';
