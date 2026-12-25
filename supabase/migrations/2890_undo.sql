-- Undo of 2890. The 30 day overrides already given stay (1510).
drop trigger if exists kyc_overrides_answer_request on public.kyc_overrides;
drop function if exists public.tg_kyc_override_answers();
drop function if exists public.kyc_override_ask(uuid, text);
drop function if exists public.kyc_override_decide(uuid, boolean, text);
drop function if exists public.kyc_override_request_for(uuid);
drop function if exists public.kyc_override_requests_waiting();
drop table if exists public.kyc_override_requests;
