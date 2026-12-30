-- 4039 · A save repeated after a dropped line gives the same record, not a second one (test round of 28 Dec: the answer to a save was lost, Save was pressed again, and there were two bookings or two proformas)
-- form_saves: which record a form has made. The form sends a key of its own with every save; the key of one person's form names one record.
-- save_invoice_once(p, key): the same as save_invoice, which it calls and which is not changed. When this form has saved before and the answer was lost, the same content gives the record back,
--   and changed content goes on that record, not on a new one. When somebody else saved it in between, save_invoice refuses it as before.
-- rks_new_booking_once(row, more, key): the same as rks_new_booking, which it calls and which is not changed. A key that has made a booking gives that booking back.
-- Rights: nothing new. Both run with the rights of the person, and the two old functions ask what they always asked. A person reads and writes the keys of his own forms only.
-- Kinetic's NVOCC booking needs nothing here: its form sends the booking's own id. Fedrex: not used. Undo: 4039_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4039 and signature = '(done)') then raise exception '4039 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again

create table public.form_saves (
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id), made_by uuid not null default auth.uid(), form_key uuid not null, kind text not null check (kind in ('invoice', 'rks_booking')),
  record_id uuid not null, saved_at timestamptz, content text, made_at timestamptz not null default now(), primary key (made_by, tenant_id, kind, form_key));
alter table public.form_saves enable row level security;
revoke all on public.form_saves from public, anon, authenticated;
grant select, insert, update, delete on public.form_saves to authenticated;
create policy "own forms" on public.form_saves for all to authenticated using (made_by = (select auth.uid()) and tenant_id = (select public.auth_tenant_id())) with check (made_by = (select auth.uid()) and tenant_id = (select public.auth_tenant_id()));

create function public.save_invoice_once(p jsonb, p_key uuid) returns uuid language plpgsql set search_path to 'public' as $$
declare f public.form_saves%rowtype; v_at timestamptz; v_id uuid; v_what text := md5((p - 'id' - 'expected_saved_at')::text);
begin
  if p_key is null then return public.save_invoice(p); end if;
  perform pg_advisory_xact_lock(hashtextextended('form_saves:' || p_key::text, 0)); -- a second press waits for the first one, which may still be running
  select * into f from public.form_saves s where s.made_by = auth.uid() and s.tenant_id = public.auth_tenant_id() and s.kind = 'invoice' and s.form_key = p_key;
  if found and coalesce(nullif(p ->> 'id', '')::uuid, f.record_id) = f.record_id then
    select i.saved_at into v_at from public.invoices i where i.id = f.record_id and i.tenant_id = f.tenant_id and i.deleted_at is null;
    -- the form does not know about its own last save: the answer was lost
    if found and nullif(p ->> 'expected_saved_at', '')::timestamptz is distinct from f.saved_at then
      if v_at = f.saved_at and f.content = v_what then return f.record_id; end if;
      if v_at = f.saved_at or nullif(p ->> 'id', '') is null then p := p || jsonb_build_object('id', f.record_id, 'expected_saved_at', f.saved_at); end if;
    end if;
  end if;
  v_id := public.save_invoice(p);
  select i.saved_at into v_at from public.invoices i where i.id = v_id;
  insert into public.form_saves (form_key, kind, record_id, saved_at, content) values (p_key, 'invoice', v_id, v_at, v_what)
    on conflict (made_by, tenant_id, kind, form_key) do update set record_id = excluded.record_id, saved_at = excluded.saved_at, content = excluded.content, made_at = now();
  delete from public.form_saves s where s.made_by = auth.uid() and s.made_at < now() - interval '30 days';
  return v_id;
end $$;

create function public.rks_new_booking_once(p_row jsonb, p_more jsonb, p_key uuid) returns table (id uuid, ref text, again boolean) language plpgsql set search_path to 'public' as $$
declare v_id uuid; v_ref text;
begin
  if p_key is null then return query select b.id, b.ref, false from public.rks_new_booking(p_row, p_more) b; return; end if;
  perform pg_advisory_xact_lock(hashtextextended('form_saves:' || p_key::text, 0));
  select f.id, f.ref into v_id, v_ref from public.form_saves s join public.ff_shipments f on f.id = s.record_id and f.tenant_id = s.tenant_id
   where s.made_by = auth.uid() and s.tenant_id = public.auth_tenant_id() and s.kind = 'rks_booking' and s.form_key = p_key;
  if found then return query select v_id, v_ref, true; return; end if;
  select b.id, b.ref into v_id, v_ref from public.rks_new_booking(p_row, p_more) b;
  insert into public.form_saves (form_key, kind, record_id) values (p_key, 'rks_booking', v_id)
    on conflict (made_by, tenant_id, kind, form_key) do update set record_id = excluded.record_id, made_at = now();
  delete from public.form_saves s where s.made_by = auth.uid() and s.made_at < now() - interval '30 days';
  return query select v_id, v_ref, false;
end $$;
revoke all on function public.save_invoice_once(jsonb, uuid), public.rks_new_booking_once(jsonb, jsonb, uuid) from public, anon;
grant execute on function public.save_invoice_once(jsonb, uuid), public.rks_new_booking_once(jsonb, jsonb, uuid) to authenticated;
insert into public._functions_before (migration, signature, body) values (4039, '(done)', 'select 1');
notify pgrst, 'reload schema';
