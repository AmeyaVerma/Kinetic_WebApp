-- 1270 undo: payments and payables go back to the full amount, then the TDS fields and slabs are removed (values typed are lost).
create or replace function public._1270_unpatch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'), 'g');
end $$;
select public._1270_unpatch('public.record_purchase_payment(uuid,numeric,text,date)'::regprocedure,
  $p$b.amount_inr - coalesce(b.tds_amount, 0)$p$, $p$b.amount_inr$p$);
select public._1270_unpatch('public.record_purchase_payment(uuid,numeric,text,date)'::regprocedure,
  $p$the balance after TDS$p$, $p$the balance$p$);
select public._1270_unpatch('public.record_purchase_payment(uuid,numeric,text,date)'::regprocedure,
  $p$amount_inr - tds_amount - 0.005$p$, $p$amount_inr - 0.005$p$);
select public._1270_unpatch('public.payables_list()'::regprocedure, $p$b.amount_inr - coalesce(b.tds_amount, 0) - b.paid_inr$p$, $p$b.amount_inr - b.paid_inr$p$);
select public._1270_unpatch('public.payables_list_nvocc()'::regprocedure, $p$b.amount_inr - coalesce(b.tds_amount, 0) - b.paid_inr$p$, $p$b.amount_inr - b.paid_inr$p$);
drop function public._1270_unpatch(regprocedure, text, text);
drop function if exists public.set_purchase_tds(uuid, uuid);
drop trigger if exists vendor_bills_tds_calc on public.vendor_bills;
drop function if exists public.vendor_bills_tds_calc();
alter table public.vendor_bills drop column if exists tds_amount;
alter table public.vendor_bills drop column if exists tds_rate;
alter table public.vendor_bills drop column if exists tds_name;
alter table public.vendor_bills drop column if exists tds_slab_id;
drop table if exists public.tds_slabs;
