-- A second run stops here and changes nothing; 3918_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3918 and signature = '(done)') then raise exception '3918 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3918 (Siddharth on RKS, 29 Dec 2026, and "wherever applicable use the same changes for fedrex", 30 Dec):
-- 1. "gst can only be 18% in total": a charge in the Fedrex charge master carries 18. Proformas, tax invoices and notes take the rate from there, so they follow.
--    A purchase bill keeps the rate on the vendor's paper.
-- 2. "not without admin approval": a credit note is approved or rejected by an Admin only. Debit notes stay with the approvals tick.
-- No invoice, note or charge that is there is changed. Only Fedrex's own table and function.
insert into public._functions_before (migration, signature, body) select 3918, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_note_before()']) s;
do $x$ declare d text := pg_get_functiondef('public.cfs_note_before()'::regprocedure); a text := $a$      if old.created_by = auth.uid()$a$;
begin
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3918: cfs_note_before is not as expected'; end if;
  execute replace(d, a, $b$      if old.kind = 'credit' and not public.is_admin() then raise exception 'A credit note is approved or rejected by an Admin.' using errcode = 'insufficient_privilege'; end if;
$b$ || a);
end $x$;

create function public.cfs_charge_gst_18() returns trigger language plpgsql set search_path to 'public' as $f$
begin
  if new.gst_rate is distinct from 18 then raise exception 'GST is 18%% in total: CGST 9 and SGST 9, or IGST 18. % cannot be saved.', coalesce(new.gst_rate::text, 'A blank') using errcode = 'check_violation'; end if;
  return new;
end $f$;
revoke all on function public.cfs_charge_gst_18() from public, anon, authenticated;
create trigger cfs_charge_gst_18 before insert or update of gst_rate on public.cfs_charges for each row execute function public.cfs_charge_gst_18();
insert into public._functions_before (migration, signature, body) values (3918, '(done)', '');
