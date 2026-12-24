-- 3405 (F195). RKS only. A problem reported from the ERP rings Ameya's bell: until now it only waited under Settings, and the mail about it cannot leave yet.
create or replace function public.tg_problem_report_bell() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if public.is_rks_tenant(new.tenant_id) then
    perform public.notify_user(new.tenant_id, '03fa248f-d9df-4be8-b43b-8e43d22c40e2', 'problem_report', 'Problem reported by ' || coalesce((select name from public.profiles where id = new.user_id), 'staff'),
      left(coalesce(nullif(trim(new.note), ''), 'A picture without words'), 300), '/settings?tab=problems');
  end if;
  return null;
exception when others then return null; -- the report itself is always kept
end $function$;
revoke all on function public.tg_problem_report_bell() from public, anon, authenticated;
drop trigger if exists problem_report_bell on public.problem_reports;
create trigger problem_report_bell after insert on public.problem_reports for each row execute function public.tg_problem_report_bell();
