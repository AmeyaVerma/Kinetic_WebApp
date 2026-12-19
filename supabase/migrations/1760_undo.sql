-- Undo 1760: puts system_check_line back to its 1580 text (RKS only).
begin;
do $m$
declare d text; n text; s int; e int;
begin
  d := pg_get_functiondef('public.system_check_line(text,uuid)'::regprocedure);
  if position('1760' in d) = 0 then raise notice '1760 undo: nothing to undo'; return; end if;
  n := replace(d, $a$  -- 1760: Kinetic too (tax invoices and NVOCC DO letters)
  if v_t is null or not (public.is_rks_tenant(v_t) or public.kl_tenant(v_t)) then return jsonb_build_object('line', null); end if;$a$,
    $a$  if v_t is null or not public.is_rks_tenant(v_t) then return jsonb_build_object('line', null); end if;$a$);
  n := replace(n, $b$    if not public.is_rks_tenant(v_t) then return jsonb_build_object('line', null); end if; -- 1760: HBL draft line stays RKS only
$b$, '');
  s := position($c$  elsif p_table = 'bookings' then$c$ in n);
  e := position($c$  end if;
  return jsonb_build_object('line', null);$c$ in n);
  if s = 0 or e <= s then raise exception '1760 undo: text not as expected; nothing changed'; end if;
  n := substr(n, 1, s - 1) || substr(n, e);
  if position('1760' in n) > 0 then raise exception '1760 undo: 1760 text left; nothing changed'; end if;
  execute n;
end $m$;
commit;
