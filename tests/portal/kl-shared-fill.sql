insert into public._functions_before (migration, signature, body) select m, '(done)', 'select 1' from generate_series(3820, 3824) m on conflict do nothing;
-- Stand-ins for 3820 to 3823: one NVOCC booking 'NV1' of the customer u(1200 + 1), so the shared functions can be seen joining both trades.
create function public._t_kl_mine() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public._portal_rules_on(public.auth_tenant_id()) and public.kl_tenant(public.auth_tenant_id()) and public.rks_portal_party() = '00000000-0000-0000-0000-000000001201'::uuid $$;
create or replace function public._kl_portal_rows()
returns table(id uuid, ref text, direction text, mode text, customer_reference text, origin text, port_of_loading text, destination text, fpod text, etd date, eta date, workflow_status text, lc_stage text, lc_closed boolean,
              on_hold boolean, do_issued boolean, hbl_no text, container_type text, number_of_containers text, created_at timestamptz, hbl_draft_waiting boolean, hold_line text, kind text, status_text text)
language sql stable security definer set search_path to 'public' as $$ select b.id, b.booking_ref, 'Import', 'NVOCC', null, null, 'Demoport', 'Nhava Sheva', null, null::date, current_date + 2, null, null, false, false, false, null, '20GP', '1', now() - interval '1 day', true, null, 'nvocc', 'Sailed'
  from public.bookings b where b.booking_ref = 'NV1' and public._t_kl_mine() $$;
create or replace function public._kl_portal_booking(p_ref text) returns jsonb language sql stable security definer set search_path to 'public' as $$ select to_jsonb(r) from public._kl_portal_rows() r where r.ref = p_ref $$;
create or replace function public._kl_portal_docs() returns table(id uuid, booking_ref text, slot text, version integer, file_name text, published_at timestamptz) language sql stable security definer set search_path to 'public' as $$
  select d.id, 'NV1', d.slot, d.version, d.file_name, d.sent_at from public.kl_portal_docs d where d.slot <> 'HBL_DRAFT' and public._t_kl_mine() $$;
create or replace function public._kl_portal_doc_file(p_id uuid) returns table(tenant_id uuid, storage_path text, file_name text) language sql stable security definer set search_path to 'public' as $$
  select d.tenant_id, d.storage_path, d.file_name from public.kl_portal_docs d where d.id = p_id and public._t_kl_mine() $$;
create or replace function public._kl_portal_drafts()
returns table(id uuid, booking_ref text, pol text, pod text, version integer, file_name text, sent_at timestamptz, status text, decided_at timestamptz, decided_by_name text, correction text, can_open boolean, can_answer boolean, can_correct boolean)
language sql stable security definer set search_path to 'public' as $$ select d.id, 'NV1', 'A', 'B', d.version, d.file_name, d.sent_at, d.status, d.decided_at, d.decided_by_name, d.correction, true, d.status = 'Waiting', false from public.kl_portal_docs d where d.slot = 'HBL_DRAFT' and public._t_kl_mine() $$;
create or replace function public._kl_portal_decide_draft(p_review uuid, p_approve boolean, p_correction text) returns boolean language plpgsql security definer set search_path to 'public' as $$ begin
  if not coalesce(public._t_kl_mine(), false) then return false; end if;
  update public.kl_portal_docs d set status = case when p_approve then 'Approved' else 'Correction' end where d.id = p_review; return found; end $$;
create or replace function public._kl_portal_boxes()
returns table(ref text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date, days_used integer, days_left integer, over_days integer, amount numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $$ select 'NV1', 'KLNU1234567', '20GP', current_date, null::date, null::integer, null::date, null::integer, null::integer, null::integer, null::numeric, null::text, 'Not started', 6 where public._t_kl_mine() $$;
create or replace function public._kl_portal_sheet() returns jsonb language sql stable security definer set search_path to 'public' as $$ select case when public._t_kl_mine() then '[{"ref": "NV1"}]'::jsonb else '[]'::jsonb end $$;
create or replace function public._kl_do_ask_state(p_booking uuid, p_ff uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$ select '{"can_request_do": true, "do_requested": false}'::jsonb $$;
