-- 3320 (RKS audit F10, F11, F24). What a booking is (held, closed, cancelled, a test, paid, its sell) changes only through its own button and that
-- button's rule. Until now "Shipment details: do" let a login write these columns straight into the table, past the buttons that refuse it.
--  F10: a direct write of those columns by anyone but an Admin is refused. The database's own functions (Hold, Close, Reuse, Mark as test ...) are not
--       touched: they run as the owner, so the check looks at who runs the statement, not at a flag someone could forget.
--  F11: the KYC exemption mark counts only with a real approval of an Admin behind it, and nobody writes it directly. A customer goes from Local to
--       Overseas (which ends the KYC need) only by an Admin, in a company that blocks on KYC. Papers uploaded by staff still count at once.
--  F24: the old "DO issued" mark (read by the customer portal) follows the DO rule of the Lifecycle.
-- RKS and Kinetic: every column below. Any other company (Fedrex writes some of them from its older screen): only the ones no screen writes.

create or replace function public.guard_ff_direct_fields() returns trigger language plpgsql set search_path to 'public' as $$
declare v_admin boolean; v_strict boolean; v_rks boolean; w text;
begin
  -- SECURITY INVOKER on purpose: inside a SECURITY DEFINER function current_user is its owner, so only a write straight from a login is checked
  if current_user not in ('authenticated', 'anon') or pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'INSERT' then
    if new.kyc_override_id is not null then w := 'the KYC exemption';
    elsif new.closed_at is not null or new.reopen_until is not null then w := 'closing'; end if;
  else
    if new.kyc_override_id is distinct from old.kyc_override_id and new.kyc_override_id is not null then w := 'the KYC exemption'; end if;
  end if;
  if w is not null then raise exception 'This cannot be changed here: %.', w using errcode = 'insufficient_privilege'; end if;
  v_admin := public.is_admin();
  if v_admin then return new; end if;
  v_strict := public.ff_rules_tenant(new.tenant_id); v_rks := public.is_rks_tenant(new.tenant_id);
  if tg_op = 'INSERT' then
    if coalesce(new.on_hold, false) then w := 'the hold';
    elsif coalesce(new.is_test, false) then w := 'the test mark';
    elsif new.cancelled_at is not null or (v_strict and new.workflow_status in ('Cancelled', 'Closed')) then w := 'cancelling';
    elsif v_strict and (coalesce(new.paid, false) or coalesce(new.client_invoiced, false)) then w := 'paid or invoiced';
    elsif v_strict and coalesce(new.do_issued, false) then w := 'the DO release';
    elsif v_rks and (coalesce(new.sell_amount, 0) <> 0 or new.quoted_sell is not null) then w := 'the sell amount'; end if;
  else
    if (new.on_hold, new.hold_reason, new.hold_until, new.hold_note) is distinct from (old.on_hold, old.hold_reason, old.hold_until, old.hold_note) then w := 'the hold';
    elsif (new.closed_at, new.closed_by, new.reopen_until) is distinct from (old.closed_at, old.closed_by, old.reopen_until) then w := 'closing';
    elsif (new.cancelled_at, new.cancelled_reason) is distinct from (old.cancelled_at, old.cancelled_reason) then w := 'cancelling';
    elsif new.is_test is distinct from old.is_test then w := 'the test mark';
    elsif new.reused_at is distinct from old.reused_at then w := 'reuse';
    elsif not v_strict then w := null;
    elsif new.workflow_status is distinct from old.workflow_status then w := 'the booking''s status';
    elsif new.stage is distinct from old.stage then w := 'the booking''s stage';
    elsif new.credit_hold is distinct from old.credit_hold then w := 'the credit hold';
    elsif (new.paid, new.client_invoiced) is distinct from (old.paid, old.client_invoiced) then w := 'paid or invoiced';
    elsif new.do_issued is distinct from old.do_issued then w := 'the DO release';
    elsif (new.sell_amount, new.quoted_sell) is distinct from (old.sell_amount, old.quoted_sell) and (v_rks or not public.can('rb.rates.use')) then w := 'the sell amount'; end if;
  end if;
  if w is not null then raise exception 'You do not have access to change this (%). Ask an Admin.', w using errcode = 'insufficient_privilege'; end if;
  return new;
end $$;
revoke all on function public.guard_ff_direct_fields() from public, anon;
grant execute on function public.guard_ff_direct_fields() to authenticated;
drop trigger if exists a00_guard_ff_direct_fields on public.ff_shipments;
create trigger a00_guard_ff_direct_fields before insert or update on public.ff_shipments for each row execute function public.guard_ff_direct_fields();

-- F11: the mark counts only with a real approval of this company behind it
do $x$
declare d text; a text := 'select s.kyc_override_id is not null'; b text := 'select exists (select 1 from public.kyc_overrides o where o.id = s.kyc_override_id and o.tenant_id = s.tenant_id and o.granted_by is not null) -- 3320';
begin
  d := pg_get_functiondef('public.ff_kyc_running(uuid)'::regprocedure);
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3320: ff_kyc_running is not as expected'; end if;
  execute replace(d, a, b);
end $x$;

-- F11: Local to Overseas by an Admin only. Runs after ac_party_type_from_country_gstin, which works the type out from the country and GSTIN.
create or replace function public.guard_party_overseas() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or new.party_type is distinct from 'Overseas' or old.party_type is not distinct from 'Overseas' then return new; end if;
  if not public.kyc_block_enforced(new.tenant_id) or public.is_admin() then return new; end if;
  raise exception 'Only an Admin can change a customer from Local to Overseas, because an Overseas customer needs no KYC. Ask an Admin to change the country.' using errcode = 'insufficient_privilege';
end $$;
revoke all on function public.guard_party_overseas() from public, anon;
drop trigger if exists ad_guard_party_overseas on public.parties;
create trigger ad_guard_party_overseas before update on public.parties for each row execute function public.guard_party_overseas();

-- F24
do $x$
declare d text; a text := 'v := public.release_blocked_reason(null, new.id);';
        b text := 'v := case when public.is_rks_tenant(new.tenant_id) then nullif(public._rks_do_block_reason(new.id), '''') else public.release_blocked_reason(null, new.id) end; -- 3320';
begin
  d := pg_get_functiondef('public.guard_ff_do_release()'::regprocedure);
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3320: guard_ff_do_release is not as expected'; end if;
  execute replace(d, a, b);
end $x$;
