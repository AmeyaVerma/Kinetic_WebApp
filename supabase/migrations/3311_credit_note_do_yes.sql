-- 3311 (audit F6; the owner's answer: "Admin yes needed for DO"). A credit note is still issued without any approval, but it no longer lifts the DO block by
-- itself: where an invoice is settled only because of a credit note, the DO waits until an admin has said yes to that note. A note an admin issued
-- himself is his yes. RKS only (the DO block itself is RKS only).
create table if not exists public.rks_credit_note_yes (
  note_id uuid primary key references public.invoices(id), tenant_id uuid not null, by_user uuid not null, by_name text not null, at timestamptz not null default now());
alter table public.rks_credit_note_yes enable row level security; -- no policy: read and written only through the functions below
revoke all on public.rks_credit_note_yes from public, anon, authenticated;
create index if not exists rks_credit_note_yes_tenant on public.rks_credit_note_yes (tenant_id);

-- a live, issued credit note no admin has said yes to
create or replace function public._rks_note_open(p_note uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.invoices n where n.id = p_note and n.doc_kind = 'Credit Note' and n.locked_at is not null and n.deleted_at is null and coalesce(n.status, '') not in ('Cancelled', 'Void')
     and not exists (select 1 from public.rks_credit_note_yes y where y.note_id = n.id)
     and not exists (select 1 from public.memberships m where m.user_id = n.note_approved_by and m.tenant_id = n.tenant_id and m.role = 'admin')) $$;
revoke all on function public._rks_note_open(uuid) from public, anon, authenticated;

-- true when the invoice counts as settled only because of such a note
create or replace function public._rks_credit_holds(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select w.sum > 0.005 and coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) + w.sum - public._invoice_settled(i.id) > 1 -- up to 1 is a round-off, which counts as paid
    from public.invoices i cross join lateral (select coalesce(sum(coalesce(n.grand_total, n.total_inr, 0)), 0) sum from public.invoices n
      where n.against_invoice_id = i.id and n.doc_kind = 'Credit Note' and public._rks_note_open(n.id)) w where i.id = p_inv), false) $$;
revoke all on function public._rks_credit_holds(uuid) from public, anon, authenticated;

-- a booking whose DO is still to go to the CHA
create or replace function public._rks_do_to_go(p_ff uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_shipments s where s.id = p_ff and s.deleted_at is null and coalesce(s.booking_type, '') <> 'Export'
     and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id and l.code = 'imp_do_release_cha' where t.ff_shipment_id = s.id and t.unticked_at is null and not coalesce(t.skipped, false))) $$;
revoke all on function public._rks_do_to_go(uuid) from public, anon, authenticated;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._rks_do_block_reason(uuid)', $a$select coalesce(i.erp_ref, i.invoice_no, 'an invoice') as ref$a$,
      $b$select coalesce(i.erp_ref, i.invoice_no, 'an invoice') || case when public._rks_credit_holds(i.id) then ' (its credit note needs an Admin''s yes)' else '' end as ref$b$],
    array['public._rks_do_block_reason(uuid)', $a$i.booking_id))) as paid$a$, $b$i.booking_id))) and not public._rks_credit_holds(i.id) as paid$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3311: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- one note's state (anyone who may read invoices), or every note a DO is waiting for (admins)
create or replace function public.rks_credit_notes_for_do(p_note uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.is_rks_tenant(v_t) or not public.is_staff() or not public.can_read_invoices() or (p_note is null and not public.is_admin()) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'ref', coalesce(n.erp_ref, n.invoice_no), 'against', coalesce(a.erp_ref, a.invoice_no), 'party', n.party_name, 'currency', n.currency,
      'total', coalesce(n.grand_total, n.total_inr), 'reason', concat_ws(': ', n.note_reason, n.note_reason_note), 'by', n.tax_invoice_by, 'on', n.locked_at, 'ff_id', a.ff_shipment_id, 'booking', s.ref,
      'open', public._rks_note_open(n.id), 'holds', public._rks_do_to_go(a.ff_shipment_id) and public._rks_credit_holds(a.id), 'yes_at', y.at, 'yes_by', case when public.is_admin() then y.by_name end) order by n.locked_at desc)
    from public.invoices n join public.invoices a on a.id = n.against_invoice_id and a.deleted_at is null left join public.ff_shipments s on s.id = a.ff_shipment_id
    left join public.rks_credit_note_yes y on y.note_id = n.id
   where n.tenant_id = v_t and n.doc_kind = 'Credit Note' and n.locked_at is not null and n.deleted_at is null
     and (n.id = p_note or (p_note is null and public._rks_note_open(n.id) and public._rks_do_to_go(a.ff_shipment_id) and public._rks_credit_holds(a.id)))), '[]'::jsonb);
end $$;
revoke all on function public.rks_credit_notes_for_do(uuid) from public, anon;
grant execute on function public.rks_credit_notes_for_do(uuid) to authenticated;

create or replace function public.rks_credit_note_say_yes(p_note uuid, p_on boolean default true) returns text language plpgsql security definer set search_path to 'public' as $$
declare n public.invoices%rowtype; v_me text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can say yes to this.' using errcode = 'insufficient_privilege'; end if;
  select * into n from public.invoices where id = p_note and tenant_id = public.auth_tenant_id() and doc_kind = 'Credit Note' and locked_at is not null and deleted_at is null;
  if not found or not public.is_rks_tenant(n.tenant_id) then raise exception 'That credit note does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(p_on, true) then
    select name into v_me from public.profiles where id = auth.uid();
    insert into public.rks_credit_note_yes (note_id, tenant_id, by_user, by_name) values (n.id, n.tenant_id, auth.uid(), coalesce(v_me, 'Admin')) on conflict (note_id) do nothing;
  else
    delete from public.rks_credit_note_yes where note_id = n.id;
  end if;
  update public.notifications set read_at = now() where tenant_id = n.tenant_id and type = 'credit_note_do' and link = '/invoice-approvals?note=' || n.id and read_at is null;
  perform public.audit_event(case when coalesce(p_on, true) then 'INSERT' else 'DELETE' end, 'rks_credit_note_yes', n.id, jsonb_build_object('note', coalesce(n.erp_ref, n.invoice_no), 'do_may_go', coalesce(p_on, true)));
  return case when coalesce(p_on, true) then coalesce(n.erp_ref, n.invoice_no) || ' now counts for the DO.' else coalesce(n.erp_ref, n.invoice_no) || ' no longer counts for the DO.' end;
end $$;
revoke all on function public.rks_credit_note_say_yes(uuid, boolean) from public, anon;
grant execute on function public.rks_credit_note_say_yes(uuid, boolean) to authenticated;

-- the admins are told when a DO starts waiting for them
create or replace function public.tg_rks_credit_note_tell() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.doc_kind = 'Credit Note' and old.locked_at is null and new.locked_at is not null and new.against_invoice_id is not null and public.is_rks_tenant(new.tenant_id)
     and public._rks_note_open(new.id) and public._rks_credit_holds(new.against_invoice_id)
     and exists (select 1 from public.invoices a where a.id = new.against_invoice_id and public._rks_do_to_go(a.ff_shipment_id)) then
    perform public.notify_user(new.tenant_id, m.user_id, 'credit_note_do', 'Credit note ' || coalesce(new.erp_ref, new.invoice_no, '') || ': the DO needs your yes',
      coalesce(new.party_name, 'Customer') || ' · made by ' || coalesce(new.tax_invoice_by, 'Accounts'), '/invoice-approvals?note=' || new.id)
      from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active' where m.tenant_id = new.tenant_id and m.role = 'admin' and not coalesce(public._is_test_user(m.user_id), false);
  end if;
  return null;
end $$;
revoke all on function public.tg_rks_credit_note_tell() from public, anon, authenticated;
drop trigger if exists zz_rks_credit_note_tell on public.invoices;
create trigger zz_rks_credit_note_tell after update of locked_at on public.invoices for each row execute function public.tg_rks_credit_note_tell();
