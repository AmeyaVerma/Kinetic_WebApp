-- A second run stops here and changes nothing; 3810_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3810 and signature = '(done)') then raise exception '3810 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3810 (docs/KINETIC_PORTAL_RULES.md, 26 Dec 2026): the switch and the storage for the Kinetic customer portal. After 3758 and 3800 to 3804. Nothing changes by this file alone.
-- 1. _portal_rules_on(company): the customer portal rules hold here. RKS always; Kinetic while its kl_settings row 'portal_rules' is true (3830 turns it on); Fedrex no.
-- 2. kl_portal_docs: what was sent to the customer on an NVOCC booking, with BL drafts and their answers. portal_doc_asks.form: a shipping instruction as the customer typed it.
-- 3. The _kl_portal_* helpers the shared portal functions ask for NVOCC bookings. Empty here; 3820 to 3823 fill them, with the same names, arguments and columns.
create or replace function public._portal_rules_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select public.feature_on(p_tenant, 'portal_rules') $$;
revoke all on function public._portal_rules_on(uuid) from public, anon, authenticated;
comment on function public._portal_rules_on(uuid) is 'Do the customer portal rules (docs/RKS_PORTAL_RULES.md) hold for this company? RKS always, Kinetic by its switch portal_rules.';
insert into public.kl_settings (tenant_id, key, value, note, updated_by)
select t.id, 'portal_rules', 'false'::jsonb, 'Customer portal: the same rules as RKS', 'migration 3810' from public.tenants t where t.company_kind = 'kinetic' on conflict (tenant_id, key) do nothing;

alter table public.portal_doc_asks add column if not exists form jsonb;
comment on column public.portal_doc_asks.form is 'The shipping instruction as the customer typed it on the portal. Staff accept what goes on the booking.';

create table if not exists public.kl_portal_docs (
  id uuid primary key, tenant_id uuid not null, booking_id uuid not null references public.bookings(id), bl_id uuid references public.bls(id),
  slot text not null check (slot in ('HBL_DRAFT', 'HBL', 'CAN', 'DO')), version int not null, file_name text not null, storage_path text not null unique,
  text_stamp text, -- drafts: the BL text the customer was shown
  sent_at timestamptz not null default now(), sent_by uuid, sent_by_name text, withdrawn_at timestamptz, withdrawn_by_name text,
  status text check (status in ('Waiting', 'Approved', 'Correction', 'Withdrawn')), -- drafts only
  decided_at timestamptz, decided_by uuid, decided_by_name text, correction text, decided_via text check (decided_via in ('Portal', 'Mail')), recorded_by_name text);
create index if not exists kl_portal_docs_booking on public.kl_portal_docs (booking_id, slot);
alter table public.kl_portal_docs enable row level security;
revoke all on public.kl_portal_docs from public, anon, authenticated;
comment on table public.kl_portal_docs is 'Documents staff sent to the customer on an NVOCC booking, BL drafts and their answers included. Read and written only by functions.';

create or replace function public._kl_portal_rows()
returns table(id uuid, ref text, direction text, mode text, customer_reference text, origin text, port_of_loading text, destination text, fpod text, etd date, eta date, workflow_status text, lc_stage text, lc_closed boolean,
              on_hold boolean, do_issued boolean, hbl_no text, container_type text, number_of_containers text, created_at timestamptz, hbl_draft_waiting boolean, hold_line text, kind text, status_text text)
language sql stable security definer set search_path to 'public' as $$ -- stub 3810
  select null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::text, null::text, null::date, null::date, null::text, null::text, null::boolean,
         null::boolean, null::boolean, null::text, null::text, null::text, null::timestamptz, null::boolean, null::text, null::text, null::text where false $$;
create or replace function public._kl_portal_booking(p_ref text) returns jsonb language sql stable security definer set search_path to 'public' as $$ select null::jsonb -- stub 3810
$$;
create or replace function public._kl_portal_docs() returns table(id uuid, booking_ref text, slot text, version integer, file_name text, published_at timestamptz)
language sql stable security definer set search_path to 'public' as $$ -- stub 3810
  select null::uuid, null::text, null::text, null::integer, null::text, null::timestamptz where false $$;
create or replace function public._kl_portal_doc_file(p_id uuid) returns table(tenant_id uuid, storage_path text, file_name text)
language sql stable security definer set search_path to 'public' as $$ -- stub 3810
  select null::uuid, null::text, null::text where false $$;
create or replace function public._kl_portal_drafts()
returns table(id uuid, booking_ref text, pol text, pod text, version integer, file_name text, sent_at timestamptz, status text, decided_at timestamptz, decided_by_name text, correction text, can_open boolean, can_answer boolean, can_correct boolean)
language sql stable security definer set search_path to 'public' as $$ -- stub 3810
  select null::uuid, null::text, null::text, null::text, null::integer, null::text, null::timestamptz, null::text, null::timestamptz, null::text, null::text, null::boolean, null::boolean, null::boolean where false $$;
create or replace function public._kl_portal_decide_draft(p_review uuid, p_approve boolean, p_correction text) returns boolean language sql volatile security definer set search_path to 'public' as $$ select false -- stub 3810
$$;
create or replace function public._kl_portal_boxes()
returns table(ref text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date, days_used integer, days_left integer, over_days integer, amount numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $$ -- stub 3810
  select null::text, null::text, null::text, null::date, null::date, null::integer, null::date, null::integer, null::integer, null::integer, null::numeric, null::text, null::text, null::integer where false $$;
create or replace function public._kl_portal_sheet() returns jsonb language sql stable security definer set search_path to 'public' as $$ select '[]'::jsonb -- stub 3810
$$;
create or replace function public._kl_do_ask_state(p_booking uuid, p_ff uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$ select '{"can_request_do": false, "do_requested": false}'::jsonb -- stub 3810
$$;
revoke all on function public._kl_portal_rows(), public._kl_portal_booking(text), public._kl_portal_docs(), public._kl_portal_doc_file(uuid), public._kl_portal_drafts(), public._kl_portal_decide_draft(uuid, boolean, text),
  public._kl_portal_boxes(), public._kl_portal_sheet(), public._kl_do_ask_state(uuid, uuid) from public, anon, authenticated;

insert into public._functions_before (migration, signature, body) values (3810, '(done)', 'select 1');
notify pgrst, 'reload schema';
