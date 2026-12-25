-- 3393 (RKS audit F166). The top search with two or more words also looks at the consignee, voyage and customer's reference (the vessel was there already).
do $x$
declare d text; e text[];
begin
  d := pg_get_functiondef('public.rks_smart_search(text, text[])'::regprocedure);
  foreach e slice 1 in array array[
    array[$a$'commodity','shipper'];$a$, $b$'commodity','shipper','consignee','voyage_no','customer_reference'];$b$],
    array[$a$'Commodity','Shipper'];$a$, $b$'Commodity','Shipper','Consignee','Voyage','Customer reference'];$b$],
    array[$a$f.customer_name, f.shipper, f.port_of_loading as pol$a$, $b$f.customer_name, f.shipper, f.consignee, f.voyage_no, f.customer_reference, f.port_of_loading as pol$b$]
  ] loop
    if length(d) - length(replace(d, e[1], '')) <> length(e[1]) then raise exception '3393: rks_smart_search is not as expected near: %', left(e[1], 60); end if;
    d := replace(d, e[1], e[2]);
  end loop;
  execute d;
end $x$;
