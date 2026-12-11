-- 0564 (RKS Stage 2, Siddharth's answers 11 Dec): Industry on parties; a "merge parties" tick (Admin always, Staff only when ticked); days of credit at most 60 for RKS.
begin;

alter table public.parties add column if not exists industry text;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('master.parties.merge.use', 'rks', 'Customers / Parties', 'Merge two duplicate parties (Admin always; a confirm is asked first): do', 'use', 'master.parties.view', 2093)
on conflict (key) do nothing;

do $do$
declare f record; def text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'merge_parties' loop
    def := pg_get_functiondef(f.oid);
    if position('if not public.is_admin() then raise exception ''Only an Admin can merge parties.''' in def) = 0 then raise exception 'merge_parties text not found'; end if;
    def := replace(def, 'if not public.is_admin() then raise exception ''Only an Admin can merge parties.''', 'if not (public.is_admin() or public.acc_gate(''master.parties.merge.use'', false)) then raise exception ''Only an Admin can merge parties.''');
    execute def;
  end loop;
end $do$;

alter table public.ff_shipments drop constraint if exists ff_shipments_rks_credit60_chk;
alter table public.ff_shipments add constraint ff_shipments_rks_credit60_chk
  check (tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid or days_of_credit is null or days_of_credit <= 60);

commit;
