-- 1281 undo: puts guard_invoice_party_gstin and add_ff_step_file back exactly as they were (RKS only), then drops the copy.
do $u$
declare r record;
begin
  if (select count(*) from public._kr8_gstin_before) <> 2 then raise exception '1281 undo: the saved copy is incomplete; nothing changed.'; end if;
  for r in select def from public._kr8_gstin_before loop execute r.def; end loop;
end $u$;
drop table public._kr8_gstin_before;
