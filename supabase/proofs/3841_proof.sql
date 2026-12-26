-- After 3841: every line should read ok. Catalog only.
select s k, case when to_regprocedure('public.' || s) is null then 'MISSING' when not has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'NOT GRANTED'
                 when has_function_privilege('anon', to_regprocedure('public.' || s), 'execute') then 'OPEN TO VISITORS' else 'ok' end v
  from (values ('kl_agent_boxes()'), ('kl_agent_moves()'), ('kl_agent_doc_file(uuid)'), ('kl_agent_move_send(uuid,text,text,timestamptz,text,text,jsonb,text)'), ('kl_agent_eir_folder_mine(text)')) f(s)
union all select s || ' is internal', case when to_regprocedure('public.' || s) is null then 'MISSING' when has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'OPEN' else 'ok' end
  from (values ('_kl_agent_box_rows()'), ('_kl_agent_box_note(uuid)'), ('_kl_agent_file(jsonb,text,boolean)'), ('_kl_eir_new_files(uuid,jsonb)')) f(s)
union all select f || ' changed', case when exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = f and prosrc like '%' || t || '%') then 'ok' else 'MISSING' end
  from (values ('kl_agent_boxes_at_my_port', '_kl_agent_box_rows'), ('kl_agent_report_gate_move', 'EIR file'), ('kl_decide_portal_request', '3841'), ('kl_portal_request', '3841'), ('kl_gate_eir_save', '_kl_eir_new_files'), ('tg_portal_request_decided', '3841')) x(f, t)
union all select p, case when exists (select 1 from pg_policies where schemaname = 'storage' and policyname = p) then 'ok' else 'MISSING' end from (values ('agent eir files insert'), ('agent eir files staff read')) x(p)
union all select 'the documents tab rule leaves agent EIRs alone', case when exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'rks tab documents files' and qual like '%agent-eir%') then 'ok' else 'MISSING' end;
