-- Undo 4001: Doc Drop goes, the files it filed stay where they are. The two records are kept as doc_drops_kept_4001 and nv_bl_fills_kept_4001.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.doc_drop_undo(uuid); drop function if exists public.nv_bl_fill(uuid, jsonb); drop function if exists public.doc_drop_log(text, text, text, text, text, jsonb);
drop function if exists public.doc_drop_find(text[]); drop function if exists public._doc_drop_ok();
do $k$ begin
  if to_regclass('public.doc_drops_kept_4001') is null then create table public.doc_drops_kept_4001 as table public.doc_drops; else insert into public.doc_drops_kept_4001 select * from public.doc_drops; end if;
  if to_regclass('public.nv_bl_fills_kept_4001') is null then create table public.nv_bl_fills_kept_4001 as table public.nv_bl_fills; else insert into public.nv_bl_fills_kept_4001 select * from public.nv_bl_fills; end if;
end $k$;
alter table public.doc_drops_kept_4001 enable row level security; alter table public.nv_bl_fills_kept_4001 enable row level security;
revoke all on public.doc_drops_kept_4001, public.nv_bl_fills_kept_4001 from public, anon, authenticated;
drop table public.doc_drops; drop table public.nv_bl_fills;
update public.memberships set md_parts = array_remove(md_parts, 'docdrop') where 'docdrop' = any (md_parts);
alter table public.memberships drop constraint if exists memberships_md_parts_known;
alter table public.memberships add constraint memberships_md_parts_known check (md_parts <@ array['agents', 'nvocc', 'freight']);
update public.access_sets set keys = array_remove(keys, 'home.doc_drop.use') where 'home.doc_drop.use' = any (keys);
delete from public.access_grants where key = 'home.doc_drop.use';
delete from public.access_items where key = 'home.doc_drop.use';
delete from public.access_catalogue where key = 'home.doc_drop.use';
delete from public._functions_before where migration = 4001;
notify pgrst, 'reload schema';
