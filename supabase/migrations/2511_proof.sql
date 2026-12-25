-- Proof for 2511, read-only checks after apply (run as the service role; no rows are written).
select 'table' as check, to_regclass('public.kl_gate_eirs') is not null as ok
union all select 'rls on', relrowsecurity from pg_class where oid = 'public.kl_gate_eirs'::regclass
union all select 'no direct writes', not has_table_privilege('authenticated', 'public.kl_gate_eirs', 'insert')
union all select 'save fn', to_regprocedure('public.kl_gate_eir_save(uuid, uuid, text, timestamptz, uuid, uuid, text, text, text, text, jsonb, jsonb)') is not null
union all select 'open-from-eir fn', to_regprocedure('public.kl_mnr_open_from_eir(uuid, text, text, text, text)') is not null
union all select 'files check good', public.kl_gate_eir_files_ok('[{"path":"t/gate-eir/b/x.jpg"}]', 't/gate-eir/b/')
union all select 'files check other box refused', not public.kl_gate_eir_files_ok('[{"path":"t/gate-eir/z/x.jpg"}]', 't/gate-eir/b/')
union all select 'files check dots refused', not public.kl_gate_eir_files_ok('[{"path":"t/gate-eir/b/../z.jpg"}]', 't/gate-eir/b/')
union all select 'rks/fedrex untouched (kl only)', (select count(*) = 0 from public.kl_gate_eirs g where not public.kl_tenant(g.tenant_id));
