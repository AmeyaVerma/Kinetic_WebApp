-- A second run stops here and changes nothing; 3918_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3918 and signature = '(done)') then raise exception '3918 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3918 (Siddharth on RKS, 29 Dec 2026, and "wherever applicable use the same changes for fedrex", 30 Dec):
-- 1. "gst isnt fixed at 18% it can be 5% as well but nothing more than 18%" (Siddharth, 30 Dec, for Fedrex): a charge in the Fedrex charge master carries 5 or 18.
--    Proformas, tax invoices and notes take the rate from there, so they follow. A purchase bill keeps the rate on the vendor's paper, 18 at most (3914 let it go to 40).
-- 2. "not without admin approval": a credit note is approved or rejected by an Admin only. Debit notes stay with the approvals tick.
-- No invoice, note or charge that is there is changed. Only Fedrex's own table and functions.
insert into public._functions_before (migration, signature, body) select 3918, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_note_before()', 'public.cfs_save_bill(jsonb,jsonb)']) s;
do $x$ declare d text := pg_get_functiondef('public.cfs_note_before()'::regprocedure); a text := $a$      if old.created_by = auth.uid()$a$;
begin
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3918: cfs_note_before is not as expected'; end if;
  execute replace(d, a, $b$      if old.kind = 'credit' and not public.is_admin() then raise exception 'A credit note is approved or rejected by an Admin.' using errcode = 'insufficient_privilege'; end if;
$b$ || a);
  d := pg_get_functiondef('public.cfs_save_bill(jsonb,jsonb)'::regprocedure); a := $a$not between 0 and 40) then raise exception 'GST must be between 0 and 40%%.'$a$;
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3918: cfs_save_bill is not as expected'; end if;
  execute replace(d, a, $b$not between 0 and 18) then raise exception 'GST cannot be more than 18%%.'$b$);
end $x$;

create function public.cfs_charge_gst() returns trigger language plpgsql set search_path to 'public' as $f$
begin
  if new.gst_rate is null or new.gst_rate not in (5, 18) then raise exception 'GST is 5%% or 18%% in total. % cannot be saved.', coalesce(new.gst_rate::text, 'A blank') using errcode = 'check_violation'; end if;
  return new;
end $f$;
revoke all on function public.cfs_charge_gst() from public, anon, authenticated;
create trigger cfs_charge_gst before insert or update of gst_rate on public.cfs_charges for each row execute function public.cfs_charge_gst();
insert into public._functions_before (migration, signature, body) values (3918, '(done)', '');
