-- Undo 1531: KYC in the Docs missing list goes back to the party gate alone (1530 behaviour).
do $do$
declare v_def text;
begin
  select pg_get_functiondef('public._ff_docs_missing(uuid, uuid)'::regprocedure) into v_def;
  execute replace(v_def, 'if g.blocked and not public.ff_kyc_running(p_ff) then', 'if g.blocked then');
end $do$;
revoke execute on function public._ff_docs_missing(uuid, uuid) from public, anon, authenticated;
