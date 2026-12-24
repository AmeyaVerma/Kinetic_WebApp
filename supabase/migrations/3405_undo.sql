-- Undo 3405.
drop trigger if exists problem_report_bell on public.problem_reports;
drop function if exists public.tg_problem_report_bell();
