-- 1142 — Final decisions (15 Dec), booking Comments tab: a file or screenshot can be attached to a comment.
-- Files go to a private bucket "comment-files" under <company id>/<table>/<record id>/..., readable and uploadable by the company's
-- own staff (never customers or agents). Nothing can be changed or deleted afterwards, like the comments themselves.
-- record_comments gets a files column (a list of { path, name, type, size }). add_record_comment_files() posts the comment through
-- add_record_comment (so @mentions still notify) and keeps up to 5 files. rks_booking_comments now also returns the files.
-- The screen falls back to text-only comments until this file is applied.

alter table public.record_comments add column if not exists files jsonb not null default '[]'::jsonb;

insert into storage.buckets (id, name, public, file_size_limit)
values ('comment-files', 'comment-files', false, 10485760)
on conflict (id) do nothing;

drop policy if exists "comment-files read" on storage.objects;
create policy "comment-files read" on storage.objects for select to authenticated
  using (bucket_id = 'comment-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) not in ('customer', 'agent'));
drop policy if exists "comment-files insert" on storage.objects;
create policy "comment-files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'comment-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) not in ('customer', 'agent'));

create or replace function public.add_record_comment_files(p_table text, p_record uuid, p_body text, p_mentions uuid[], p_files jsonb)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_ten uuid := public.auth_tenant_id(); f jsonb; v_files jsonb := '[]'::jsonb; v_prefix text;
begin
  if jsonb_typeof(coalesce(p_files, '[]'::jsonb)) <> 'array' then raise exception 'Files must be a list.' using errcode = 'invalid_parameter_value'; end if;
  if jsonb_array_length(coalesce(p_files, '[]'::jsonb)) > 5 then raise exception 'Attach up to 5 files to one comment.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_body), '') = '' and jsonb_array_length(coalesce(p_files, '[]'::jsonb)) = 0 then raise exception 'Write a comment or attach a file.' using errcode = 'restrict_violation'; end if;
  v_prefix := v_ten::text || '/' || p_table || '/' || p_record::text || '/';
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) loop
    if left(coalesce(f ->> 'path', ''), length(v_prefix)) <> v_prefix then raise exception 'A file is not stored under this record.' using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'comment-files' and o.name = f ->> 'path') then raise exception 'A file did not finish uploading. Attach it again.' using errcode = 'no_data_found'; end if;
    v_files := v_files || jsonb_build_array(jsonb_build_object('path', f ->> 'path', 'name', left(coalesce(nullif(trim(f ->> 'name'), ''), 'file'), 200), 'type', left(coalesce(f ->> 'type', ''), 100), 'size', nullif(f ->> 'size', '')::bigint));
  end loop;
  -- add_record_comment checks the person, the record and the mentions, and notifies
  v_id := public.add_record_comment(p_table, p_record, coalesce(nullif(trim(p_body), ''), case when jsonb_array_length(v_files) = 1 then 'Attached a file.' else 'Attached ' || jsonb_array_length(v_files) || ' files.' end), p_mentions);
  update public.record_comments set files = v_files where id = v_id;
  return v_id;
end $$;
revoke all on function public.add_record_comment_files(text, uuid, text, uuid[], jsonb) from public, anon;
grant execute on function public.add_record_comment_files(text, uuid, text, uuid[], jsonb) to authenticated;

drop function if exists public.rks_booking_comments(uuid);
create function public.rks_booking_comments(p_ff uuid)
returns table (id uuid, author_id uuid, author_name text, author_role text, body text, created_at timestamptz, files jsonb)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t) then return; end if;
  return query
  select c.id, c.author_id, c.author_name, m.role, c.body, c.created_at, c.files
    from public.record_comments c
    left join public.memberships m on m.user_id = c.author_id and m.tenant_id = v_t
   where c.tenant_id = v_t and c.table_name = 'ff_shipments' and c.record_id = p_ff
   order by c.created_at;
end $$;
revoke all on function public.rks_booking_comments(uuid) from public, anon;
grant execute on function public.rks_booking_comments(uuid) to authenticated;
