-- Undo of 4062: the switch goes off again, the certificates already issued stay with their bookings. Saved drafts are kept in kl_doc_drafts_kept.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4062) then raise exception '4062 has not been run. Nothing was changed.'; end if;
  for r in select * from public._functions_before where migration = 4062 loop
    if r.signature like '(switch) %' then update public.kl_settings set value = r.body::jsonb, updated_at = now(), updated_by = 'undo of 4062' where key = 'nv_freight_certificate' and tenant_id = substr(r.signature, 10)::uuid;
    elsif r.signature <> '(done)' then execute r.body; end if;
  end loop;
end $u$;
drop trigger if exists ad_kl_cert_only_issued on public.document_versions;
drop function if exists public.tg_kl_cert_only_issued();
drop function if exists public.kl_cert_issue(uuid, text, int, jsonb, text, text);
drop function if exists public.kl_cert_draft(uuid, jsonb);
drop function if exists public.kl_cert_state(uuid);
drop function if exists public._kl_cert_booking(uuid);
do $k$ begin
  if to_regclass('public.kl_doc_drafts_kept') is null then create table public.kl_doc_drafts_kept (like public.kl_doc_drafts); alter table public.kl_doc_drafts_kept enable row level security; revoke all on public.kl_doc_drafts_kept from public, anon, authenticated; end if;
  insert into public.kl_doc_drafts_kept select * from public.kl_doc_drafts;
end $k$;
drop table public.kl_doc_drafts;
delete from public._functions_before where migration = 4062;
notify pgrst, 'reload schema';
