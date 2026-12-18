-- 0554 (RKS bug fix BF1, bug 15, decision D2): profit and agent buy/rebate are Admin-only at the database.
-- 1. set_grant refuses these keys for anyone who is not an Admin (so they can never be given to Staff).
-- 2. The only Staff tick of this kind today (Chitra Lad, rb.rates.profit.view) is removed. Sell rates stay.
create or replace function public.rks_sensitive_key(p_key text) returns boolean language sql immutable as
$$ select p_key ~* 'profit|rebate' or p_key like 'rb.rates.agent.%' $$;

do $m$
declare d text;
begin
  d := pg_get_functiondef('public.set_grant(uuid,text,boolean)'::regprocedure);
  d := replace(d, $a$  select name into v_me from public.profiles where id = auth.uid();$a$,
    $b$  if p_on and public.rks_sensitive_key(p_key) and v_rks and coalesce((select role from public.profiles where id = p_user), '') <> 'admin' then
    raise exception 'Profit and agent buy figures are for Admins only. They cannot be ticked for Staff.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();$b$);
  if d = pg_get_functiondef('public.set_grant(uuid,text,boolean)'::regprocedure) then raise exception 'set_grant text not found'; end if;
  execute d;
end $m$;

delete from public.access_grants g using public.profiles p
 where p.id = g.user_id and g.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and p.role <> 'admin' and public.rks_sensitive_key(g.key);
