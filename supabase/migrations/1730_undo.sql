-- 1730 undo: removes the Kinetic NVOCC KYC block and puts 1510's invoice guard back word for word. 1510 itself stays.
drop trigger if exists ab_kl_guard_kyc_booking on public.bookings;
drop trigger if exists ab_kl_guard_kyc_doc on public.document_versions;
drop trigger if exists ab_kl_guard_kyc_cro on public.cro_documents;
drop trigger if exists ab_kl_guard_kyc_bl on public.bls;
drop trigger if exists ab_kl_guard_kyc_do on public.kl_delivery_orders;
drop function if exists public.kl_guard_kyc_booking();
drop function if exists public.kl_guard_kyc_doc();
drop function if exists public.kl_booking_kyc_gate(uuid);

-- 1510's guard_kyc_invoice, as applied on live (read back 19 Dec before 1730 was written)
create or replace function public.guard_kyc_invoice()
returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if not coalesce(new.made_in_erp, false) or new.party_id is null or new.deleted_at is not null then return new; end if;
  if new.type is distinct from 'AR' or new.doc_kind not in ('Proforma', 'Tax Invoice') then return new; end if;
  if tg_op = 'UPDATE' then
    if not (new.party_id is distinct from old.party_id
            or (new.doc_kind = 'Tax Invoice' and old.doc_kind is distinct from 'Tax Invoice')) then return new; end if;
  end if;
  if not public.kyc_block_enforced(new.tenant_id) then return new; end if;
  if new.ff_shipment_id is not null and public.ff_kyc_running(new.ff_shipment_id) then return new; end if;
  if new.ff_shipment_id is null and new.booking_id is not null and exists (
       select 1 from public.bookings b
         join public.company_settings c on c.tenant_id = b.tenant_id
        where b.id = new.booking_id and (c.kyc_block_since is null or b.created_at < c.kyc_block_since)) then return new; end if;
  perform public.kyc_block_raise(new.party_id, case when new.doc_kind = 'Tax Invoice' then 'The tax invoice' else 'The proforma' end);
  return new;
end $$;

drop function if exists public.kl_booking_kyc_running(uuid);
drop function if exists public.kl_booking_kyc_party(uuid);
alter table public.bookings drop column if exists kyc_override_id;
