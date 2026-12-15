-- 1212 undo: removes the free-days job and document asks, and puts the 1207 reply alert back as it was.
-- Ask threads already sent stay in Requests as ordinary threads; the ask rows themselves are dropped.
do $do$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'portal-free-days';
  end if;
end $do$;
drop trigger if exists portal_doc_ask_answered on public.portal_thread_messages;
drop function if exists public.tg_portal_doc_ask_answered();
drop function if exists public.kl_customer_box_depots();
drop function if exists public.portal_free_day_alerts();
drop function if exists public.staff_ask_document(text, uuid, uuid, text, text, date);
drop function if exists public.staff_doc_ask_set(uuid, text);
drop function if exists public.staff_doc_asks();
drop function if exists public.staff_portal_owners();
drop function if exists public.staff_portal_owner_refs(text, uuid);
drop function if exists public.portal_my_doc_asks();
drop table if exists public.portal_doc_asks;
delete from public.alert_log where kind = 'portal_free_days';
create or replace function public.tg_portal_staff_reply() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare th public.portal_threads%rowtype;
begin
  if new.from_portal or new.internal then return new; end if;
  select * into th from public.portal_threads where id = new.thread_id;
  if not found then return new; end if;
  perform public.portal_notify_party(th.tenant_id, case when th.portal_kind = 'agent' then th.agent_id else th.party_id end, th.portal_kind, 'request_reply',
    'New reply on "' || left(th.topic, 80) || '"', left(new.body, 300),
    case when th.portal_kind = 'agent' then '/agent/messages' else '/requests' end);
  return new;
end $function$;
