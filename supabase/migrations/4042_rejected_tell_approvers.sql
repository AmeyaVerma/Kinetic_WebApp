-- 4042 (approval screens, 29 Dec 2026): when a proforma is rejected, whoever had approved or pre-approved it is told too. Until now only the person who sent it was.
-- Nothing else changes: the comment on a rejection stays optional. Undo: 4042_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4042) then raise exception '4042 has already been run. Nothing was changed.'; end if; end $g$;
do $x$ declare d text; s text := 'public.rks_invoice_approval_decide(uuid,boolean,text,text)';
  a text := '    return jsonb_build_object(''result'', ''rejected'');'; begin
  d := pg_get_functiondef(s::regprocedure);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4042: % is not the text this change was written for. Nothing was changed.', s; end if;
  insert into public._functions_before (migration, signature, body) values (4042, s, d);
  execute replace(d, a, '    -- 4042: those who had approved it, or approved it ahead, are told too; not the one who rejects now, nor the sender, who is told above
    perform public.notify_user(a.tenant_id, t.u, ''request_decided'', a.doc_kind || '' '' || coalesce(a.sent_ref, '''') || '' you approved was rejected'' || case when exists (select 1 from public.memberships m where m.user_id = t.u and m.tenant_id = a.tenant_id and m.role = ''admin'') then '' by '' || v_me else '''' end,
        coalesce(v_c, ''No comment given'') || '' · it comes to you again once it is corrected'', ''/invoice-approvals?open='' || a.id)
      from (select x.decided_by u from public.rks_invoice_approval_steps x where x.approval_id = a.id and x.decision = ''Approved'' union select a.pre_approved_by where a.pre_approved_at is not null) t
      where t.u is not null and t.u is distinct from auth.uid() and t.u is distinct from a.sent_by;
' || a);
end $x$;
insert into public._functions_before (migration, signature, body) values (4042, '(done)', 'select 1');
notify pgrst, 'reload schema';
