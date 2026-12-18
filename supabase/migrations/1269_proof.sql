-- Renumbered 1269 on 17 Dec: 1268 was also used by the parties ledger (cd049d4). This file was APPLIED LIVE on 17 Dec as "1268";
-- its saved copy in the database is still named public._functions_1268_before (the undo uses that name).
-- 1268 proof (one block, everything rolled back). Applies 1268 inside the block. RKS rows are only read; Kinetic test rows are made and rolled back.
do $proof$
declare res text[] := '{}'; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_f uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
  v_u uuid; v_kyc uuid; r text; r2 text; b_sub text; b_req text; b_add text; b_party text; b_ident text; v_p uuid;
begin
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example' union all
select 'K_KYC', p.id from public.profiles p where p.email = 'test-hr@kinetic-test.example';
update public.profiles set active_tenant_id = v_k where id in (select uid from _who);
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text; o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; v := 'allowed: ' || coalesce(o, ''); exception when others then v := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
select uid into v_u from _who where tag = 'K_KYC';
-- a complete, not yet submitted KYC for the Kinetic HR test login (5 required files)
insert into public.employee_kyc (tenant_id, user_id, status, pan, aadhaar_last4) values (v_k, v_u, 'Pending', 'ABCDE1234F', '1234') returning id into v_kyc;
insert into public.employee_kyc_files (tenant_id, kyc_id, user_id, slot, version, file_name, content_type, size_bytes, storage_path)
select v_k, v_kyc, v_u, s, 1, 'TEST ' || s || '.pdf', 'application/pdf', 1000, v_k || '/' || v_u || '/proof-1268-' || s || '.pdf'
  from unnest(array['PAN', 'AADHAAR', 'ADDRESS', 'PHOTO', 'OFFER_LETTER']) s;

-- ===== before 1268 =====
r := pg_temp.try_as('K_KYC', $q$select 'ok' from (select public.kyc_submit()) z$q$);
b_sub := r || ' -> ' || (select status from public.employee_kyc where id = v_kyc);
b_req := pg_temp.try_as('K_KYC', $q$select public.kyc_request_change('PAN', 'remove', 'TEST proof', null, null, null, null)::text$q$);
update public.employee_kyc set status = 'Approved' where id = v_kyc;
b_add := pg_temp.try_as('K_KYC', format($q$select public.kyc_add_file('ID_PROOF', %L, 'TEST id.pdf', 1000, 'application/pdf')::text$q$, v_k || '/' || v_u || '/proof-1268-id-before.pdf'));
update public.employee_kyc set status = 'Pending', submitted_at = null, decided_by = null, decided_at = null where id = v_kyc;
insert into public.parties (tenant_id, code, legal_name, display_name, country, party_type, roles) values (v_k, 'PROOF1268A', 'TEST proof 1268 A', 'TEST proof 1268 A', 'Germany', 'Local', '{}') returning id into v_p;
b_party := (select coalesce(array_to_string(roles, ','), '(none)') || ' / ' || party_type from public.parties where id = v_p);
r := pg_temp.try_as('K_ADMIN', $q$select public.request_invoice_identity_change('{"lut_number":"TEST-LUT-1268-A"}'::jsonb, 'TEST proof')::text$q$);
b_ident := r || ' -> ' || coalesce((select status from public.approvals where id::text = substr(r, 10)), '?');

-- ===== 1268 (file text) =====
execute $mig0$create table if not exists public._functions_1268_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('kyc_submit', 'kyc_add_file', 'kyc_request_change', 'kyc_decide', 'parties_roles_aliases_trg', 'party_type_from_country_gstin',
                     'guard_credit_days_admin', 'portal_new_thread', 'request_invoice_identity_change')$mig0$;
execute $mig1$revoke all on public._functions_1268_before from anon, authenticated$mig1$;
execute $mig2$do $m$
declare c record; v_new text; f text;
begin
  if (select count(*) from public._functions_1268_before) <> 9 then raise exception '1268: expected 9 functions, found %.', (select count(*) from public._functions_1268_before); end if;
  for f in select distinct name from public._functions_1268_before loop
    select def into v_new from public._functions_1268_before where name = f;
    for c in select * from (values
        ('kyc_submit', 'if public.is_rks_tenant(v_ten) then', 'if public.ff_rules_tenant(v_ten) then  -- 1268: RKS and Kinetic'),
        ('kyc_add_file', 'if public.is_rks_tenant(v_ten) and k.status = ''Approved'' and v_has then',
                         'if public.ff_rules_tenant(v_ten) and k.status = ''Approved'' and v_has then'),
        ('kyc_add_file', 'elsif not (public.is_rks_tenant(v_ten) and k.status = ''Approved'') then',
                         'elsif not (public.ff_rules_tenant(v_ten) and k.status = ''Approved'') then'),
        ('kyc_request_change', 'if not public.is_rks_tenant(v_ten) then raise exception ''Asking',
                               'if not public.ff_rules_tenant(v_ten) then raise exception ''Asking'),
        ('kyc_decide', 'when public.is_rks_tenant(v_ten) and status = ''Active'' then status',
                       'when public.ff_rules_tenant(v_ten) and status = ''Active'' then status'),
        ('parties_roles_aliases_trg', 'and public.is_rks_tenant(new.tenant_id) then',
                                      'and public.ff_rules_tenant(new.tenant_id) then'),
        ('party_type_from_country_gstin', 'if not public.is_rks_tenant(new.tenant_id) then return new; end if;',
                                          'if not public.ff_rules_tenant(new.tenant_id) then return new; end if;'),
        ('guard_credit_days_admin', 'not (public.is_rks_tenant(new.tenant_id) or public.kl_tenant(new.tenant_id))',
                                    'not public.ff_rules_tenant(new.tenant_id)'),
        ('portal_new_thread', E'    if public.is_rks_tenant(public.auth_tenant_id()) then\n      select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref);\n    else\n      select b.id into v_booking',
                              E'    if public.ff_rules_tenant(public.auth_tenant_id()) then  -- 1268: RKS and Kinetic look up freight shipments\n      select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref);\n    end if;\n    if v_ship is null and not public.is_rks_tenant(public.auth_tenant_id()) then  -- Kinetic NVOCC and others: bookings\n      select b.id into v_booking'),
        ('request_invoice_identity_change', 'v_direct := public.is_rks_tenant(v_ten); -- 0839',
                                            'v_direct := public.ff_rules_tenant(v_ten); -- 0839/1268: RKS and Kinetic'),
        ('request_invoice_identity_change', '''No approval needed (RKS)''',
                                            '''No approval needed ('' || public._co_short(v_ten) || '')''')
      ) as t(fn, old_text, new_text) where t.fn = f
    loop
      if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
        raise exception '1268: % does not contain the expected text exactly once; nothing changed.', c.fn;
      end if;
      v_new := replace(v_new, c.old_text, c.new_text);
    end loop;
    execute v_new;
  end loop;
  -- only portal_new_thread may still name RKS (to skip the bookings lookup on RKS, as before)
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('kyc_submit', 'kyc_add_file', 'kyc_request_change', 'kyc_decide', 'parties_roles_aliases_trg', 'party_type_from_country_gstin',
                                'guard_credit_days_admin', 'request_invoice_identity_change')
              and p.prosrc like '%is_rks_tenant(%') then
    raise exception '1268: an RKS-only check is left.';
  end if;
end $m$$mig2$;

-- ===== after =====
res := res || (case when public.ff_rules_tenant(v_r) and public.is_rks_tenant(v_r)
                    then 'PROOF OK: RKS unchanged: every switched check (is_rks -> ff_rules) is true for RKS as before; the RKS portal lookup still skips bookings; text still "(RKS)" (' || public._co_short(v_r) || ')'
                    else 'PROOF FAILED: RKS' end);
res := res || (case when not public.ff_rules_tenant(v_f) and not (public.is_rks_tenant(v_f) or public.kl_tenant(v_f))
                    then 'PROOF OK: Fedrex unchanged (credit-days rule off before and after; KYC/parties as before)' else 'PROOF FAILED: Fedrex' end);
res := res || (case when (public.is_rks_tenant(v_k) or public.kl_tenant(v_k)) = public.ff_rules_tenant(v_k)
                    then 'PROOF OK: Kinetic credit days stay Admin only (same answer before and after)' else 'PROOF FAILED: Kinetic credit days rule changed' end);
r := pg_temp.try_as('K_KYC', $q$select 'ok' from (select public.kyc_submit()) z$q$);
r2 := r || ' -> ' || (select status from public.employee_kyc where id = v_kyc) || ' (' || coalesce((select decided_by from public.employee_kyc where id = v_kyc), '') || ')';
res := res || (case when b_sub like '%-> Submitted' and r2 like 'allowed:% -> Approved (No approval needed)'
                    then 'PROOF OK: Kinetic KYC submit: before ' || b_sub || '; now complete = accepted, no approval' else 'PROOF FAILED: KYC submit before ' || b_sub || ' after ' || r2 end);
r := pg_temp.try_as('K_KYC', format($q$select public.kyc_add_file('ID_PROOF', %L, 'TEST id.pdf', 1000, 'application/pdf')::text$q$, v_k || '/' || v_u || '/proof-1268-id.pdf'));
r2 := pg_temp.try_as('K_KYC', format($q$select public.kyc_add_file('PAN', %L, 'TEST pan2.pdf', 1000, 'application/pdf')::text$q$, v_k || '/' || v_u || '/proof-1268-pan2.pdf'));
res := res || (case when b_add like 'refused:%' and r like 'allowed:%' and r2 like 'refused:%use Replace%'
                    then 'PROOF OK: after KYC is complete, an empty slot is a plain upload; a filled slot needs Replace (before: ' || b_add || ')' else 'PROOF FAILED: KYC add before ' || b_add || ' empty ' || r || ' filled ' || r2 end);
r := pg_temp.try_as('K_KYC', $q$select public.kyc_request_change('PAN', 'remove', 'TEST proof', null, null, null, null)::text$q$);
res := res || (case when b_req like 'refused:%not switched on%' and r like 'allowed:%' and exists (select 1 from public.employee_kyc_change_requests where id::text = substr(r, 10) and status = 'Pending')
                    then 'PROOF OK: Kinetic staff can ask an Admin to change a KYC document (before: refused, not switched on)' else 'PROOF FAILED: KYC change before ' || b_req || ' after ' || r end);
insert into public.parties (tenant_id, code, legal_name, display_name, country, party_type, roles) values (v_k, 'PROOF1268B', 'TEST proof 1268 B', 'TEST proof 1268 B', 'Germany', 'Local', '{}') returning id into v_p;
r := (select coalesce(array_to_string(roles, ','), '(none)') || ' / ' || party_type from public.parties where id = v_p);
res := res || (case when r = 'Customer / Overseas' then 'PROOF OK: new Kinetic party with no roles gets Customer; Germany, no GSTIN -> Overseas (before: ' || b_party || ')' else 'PROOF FAILED: party ' || r || ' before ' || b_party end);
r := pg_temp.try_as('K_ADMIN', $q$select public.request_invoice_identity_change('{"lut_number":"TEST-LUT-1268-B"}'::jsonb, 'TEST proof')::text$q$);
r2 := coalesce((select status || ' / ' || coalesce(decided_by, '') from public.approvals where id::text = substr(r, 10)), '?');
res := res || (case when b_ident like '%-> Pending' and r2 = 'Approved / No approval needed (Kinetic)' and (select lut_number from public.company_settings where tenant_id = v_k) = 'TEST-LUT-1268-B'
                    then 'PROOF OK: Kinetic invoice identity change applies at once, logged "No approval needed (Kinetic)" (before: went to Approvals)' else 'PROOF FAILED: identity before ' || b_ident || ' after ' || r || ' / ' || r2 end);
res := res || (case when (select prosrc from pg_proc where proname = 'portal_new_thread') like '%if v_ship is null and not public.is_rks_tenant(public.auth_tenant_id())%'
                    then 'PROOF OK: portal request by reference: freight shipment first (RKS way), then Kinetic NVOCC booking; RKS skips bookings as before (checked in the function text; no portal login tested)' else 'PROOF FAILED: portal' end);
res := res || (case when not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('kyc_submit','kyc_add_file','kyc_request_change','kyc_decide','parties_roles_aliases_trg','party_type_from_country_gstin','guard_credit_days_admin','request_invoice_identity_change') and prosrc like '%is_rks_tenant(%')
                    then 'PROOF OK: 8 functions no longer RKS-only' else 'PROOF FAILED: RKS-only left' end);
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
