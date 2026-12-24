-- undo 3333
do $x$
declare e text[]; d text; f text; done text[] := '{}';
begin
  perform set_config('check_function_bodies', 'off', true);
  foreach e slice 1 in array array[
    array['public.tg_notify_member()', $b$    if coalesce(current_setting('app.quiet_status', true), '') <> '1' and new.status = 'Suspended' and old.status$b$, $a$    if new.status = 'Suspended' and old.status$a$],
    array['public.set_grant(uuid,text,boolean)', $b$  if p_on and c.retired then raise exception 'That box is no longer used: nothing in the ERP reads it.' using errcode = 'restrict_violation'; end if; -- 3333
  if p_on and public.rks_sensitive_key(p_key)$b$, $a$  if p_on and public.rks_sensitive_key(p_key)$a$],
    array['public.person_grants(uuid)', $b$     where not c.retired and (c.company = 'both' or (c.company = 'rks' and v_tk) or (c.company = 'kinetic' and not v_rks))$b$, $a$     where c.company = 'both' or (c.company = 'rks' and v_tk) or (c.company = 'kinetic' and not v_rks)$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
    if not e[1] = any (done) then done := done || e[1]; end if;
  end loop;
  perform set_config('check_function_bodies', 'on', true);
  foreach f in array done loop execute pg_get_functiondef(f::regprocedure); end loop;
end $x$;
drop policy if exists rks_margin_own_companies on public.security_settings;
update public.access_catalogue set requires = 'home.page.view' where key in ('mail.arrival.use', 'mail.digest.use', 'mail.inbox.view');
update public.access_catalogue set requires = 'cust.portal.view' where key = 'cust.portal.use';
update public.access_catalogue set requires = 'settings.restricted_lanes.view' where key = 'settings.restricted_lanes.use';
alter table public.access_catalogue drop column if exists retired;
