-- Renumbered 1269 on 17 Dec: 1268 was also used by the parties ledger (cd049d4). This file was APPLIED LIVE on 17 Dec as "1268";
-- its saved copy in the database is still named public._functions_1268_before (the undo uses that name).
-- 1268 (KR4, 17 Dec): Kinetic parties, KYC and portal follow the RKS rules (KR0 S11-S13, S19-S21, S30), plus one invoicing rule KR3 missed.
-- Each RKS-only check (is_rks_tenant) becomes ff_rules_tenant: RKS always (unchanged), Kinetic yes, Fedrex no.
--   kyc_submit                  : complete KYC = accepted, no approval (1015).
--   kyc_add_file                : after approval an empty slot is a plain upload; a filled slot is changed by request (1015).
--   kyc_request_change          : ask an Admin to replace/remove a KYC document (was "not switched on for this company").
--   kyc_decide                  : a rejected KYC leaves an Active person Active (0912).
--   parties_roles_aliases_trg   : a new party with no roles gets 'Customer'.
--   party_type_from_country_gstin: party type Local/Overseas from GSTIN and country (Control kept).
--   guard_credit_days_admin     : credit days Admin only (was RKS or kl_tenant; same companies today, now by the rules flag).
--   portal_new_thread           : a portal request by reference finds the freight shipment (RKS way); at Kinetic an NVOCC
--                                 booking reference still works if no freight shipment matches. RKS path unchanged.
--   request_invoice_identity_change (KR3 follow-up, 0839): invoice address/LUT/bank change applies at once, logged
--                                 "No approval needed (<company>)"; still "(RKS)" on RKS.
-- Masters: no rows copied; every master stays per company. Party merge is already Admin-or-tick everywhere (no change).
-- Each replacement must hit exactly once or the whole file stops. Old definitions kept in public._functions_1268_before.

create table if not exists public._functions_1268_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('kyc_submit', 'kyc_add_file', 'kyc_request_change', 'kyc_decide', 'parties_roles_aliases_trg', 'party_type_from_country_gstin',
                     'guard_credit_days_admin', 'portal_new_thread', 'request_invoice_identity_change');
revoke all on public._functions_1268_before from anon, authenticated;

do $m$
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
end $m$;
