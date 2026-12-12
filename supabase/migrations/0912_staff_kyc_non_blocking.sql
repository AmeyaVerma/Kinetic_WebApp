-- 0912 (Siddharth 35, staff KYC on first use): on RKS a staff member's KYC no longer blocks their work. They keep using the app while a
-- banner and a daily reminder in the warning icon ask for the upload, and an Admin sees who is still pending. Until now an Admin who
-- rejected a KYC also set the person's sign-in status to Rejected, which locks them out to the KYC screen. From this file on, at RKS,
-- rejecting the KYC of someone whose sign-in is Active leaves them Active (the KYC row still says Rejected, with the reason, so the
-- reminder comes back). Kinetic, Fedrex and anyone not Active (Pending KYC, Suspended) are unchanged. Approving is unchanged.
-- kyc_decide was last rewritten in place by 0310 (is_rks_tenant became ff_rules_tenant), so this patches the live text the same way
-- and stops with an error if the line it changes is not there. Nothing else changes. Not applied by this branch (SQL file only).

do $$
declare
  v_def text;
  v_old text := $o$update public.profiles set status = case when p_approve then 'Active' else 'Rejected' end where id = p_user;$o$;
  v_new text := $n$update public.profiles set status = case when p_approve then 'Active' when public.is_rks_tenant(v_ten) and status = 'Active' then status else 'Rejected' end where id = p_user;  -- 0912: an Active RKS person stays Active$n$;
begin
  select pg_get_functiondef('public.kyc_decide(uuid, boolean, text)'::regprocedure) into v_def;
  if position(v_new in v_def) > 0 then
    raise notice '0912: kyc_decide already keeps Active RKS staff Active; nothing to do.';
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception '0912: the profile line in kyc_decide is not the expected one; nothing changed. Check the live function first.';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;
