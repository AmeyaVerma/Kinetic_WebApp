-- 4059 · ODeX's HBL sheet of an import booking (Siddharth, 30 Dec): what the HBL does not print (CSN no., invoice value, seal type) is typed once and kept with the booking.
-- It is kept where the other papers' drafts are, by the same function and the same right (generate documents). RKS and Kinetic; no booking is changed.
-- Undo: 4059_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4059 and signature = '(done)') then raise exception '4059 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4059, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
alter table public.ff_doc_drafts drop constraint ff_doc_drafts_slot_check;
alter table public.ff_doc_drafts add constraint ff_doc_drafts_slot_check check (slot in ('CAN', 'FREIGHT_CERT', 'DO_REQUEST', 'JOB_ORDER', 'HBL_DRAFT', 'ODEX_HBL'));
select pg_temp.swap('public.save_ff_doc_draft(uuid,text,jsonb)', $o$'JOB_ORDER','HBL_DRAFT')$o$, $n$'JOB_ORDER','HBL_DRAFT','ODEX_HBL')$n$);
insert into public._functions_before (migration, signature, body) values (4059, '(done)', 'select 1');
notify pgrst, 'reload schema';
