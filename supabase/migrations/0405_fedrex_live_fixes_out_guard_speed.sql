-- 0405 Fedrex fixes from TEST 9 live check (11 Dec). Additive: replaces Fedrex-only functions and rewrites policies of cfs_ tables only.
--  F1 cfs_out_guard appended bare text to a text[] ("malformed array literal"), so the block message was wrong and the Admin override could never work.
--  L2 the override event now carries the person's name.
--  L1 the row rule ran can() once per row. cfs_can(key) has no row input, so wrapped in (select ...) it runs once per query.

create or replace function public.cfs_can(p_key text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_fedrex_tenant(public.auth_tenant_id()) and public.can(p_key)
$$;
revoke all on function public.cfs_can(text) from public, anon;
grant execute on function public.cfs_can(text) to authenticated;

-- the three wiring helpers now write the fast form of the rule (same meaning: the row is my company, my company is Fedrex, I hold the tick)
create or replace function public.cfs_wire(p_table text, p_key text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r text := '(tenant_id = (select public.auth_tenant_id()) and (select public.cfs_can(%L)))';
begin
  execute format('alter table public.%I enable row level security', p_table);
  execute format('revoke all on public.%I from anon, public', p_table);
  execute format('grant select, insert, update on public.%I to authenticated', p_table);
  execute format('drop policy if exists "cfs read" on public.%I', p_table);
  execute format('drop policy if exists "cfs insert" on public.%I', p_table);
  execute format('drop policy if exists "cfs update" on public.%I', p_table);
  execute format('create policy "cfs read" on public.%I for select to authenticated using (' || r || ')', p_table, p_key || '.view');
  execute format('create policy "cfs insert" on public.%I for insert to authenticated with check (' || r || ')', p_table, p_key || '.use');
  execute format('create policy "cfs update" on public.%I for update to authenticated using (' || r || ') with check (' || r || ')', p_table, p_key || '.use', p_key || '.use');
  execute format('drop trigger if exists %I on public.%I', p_table || '_audit', p_table);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', p_table || '_audit', p_table);
end $$;
revoke all on function public.cfs_wire(text, text) from public, anon, authenticated;

create or replace function public.cfs_wire_any(p_table text, p_write_key text, p_read_keys text[]) returns void
language plpgsql security definer set search_path to 'public' as $$
declare cond text := (select string_agg(format('(select public.cfs_can(%L))', k), ' or ') from unnest(p_read_keys) k);
begin
  perform public.cfs_wire(p_table, replace(p_write_key, '.use', ''));
  execute format('drop policy if exists "cfs read" on public.%I', p_table);
  execute format('create policy "cfs read" on public.%I for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (%s))', p_table, cond);
end $$;
revoke all on function public.cfs_wire_any(text, text, text[]) from public, anon, authenticated;

create or replace function public.cfs_wire_multi(p_table text, p_read_keys text[], p_write_keys text[]) returns void
language plpgsql security definer set search_path to 'public' as $$
declare rc text := (select string_agg(format('(select public.cfs_can(%L))', k), ' or ') from unnest(p_read_keys) k);
        wc text := (select string_agg(format('(select public.cfs_can(%L))', k), ' or ') from unnest(p_write_keys) k);
begin
  execute format('alter table public.%I enable row level security', p_table);
  execute format('revoke all on public.%I from anon, public', p_table);
  execute format('grant select, insert, update on public.%I to authenticated', p_table);
  execute format('drop policy if exists "cfs read" on public.%I', p_table);
  execute format('drop policy if exists "cfs insert" on public.%I', p_table);
  execute format('drop policy if exists "cfs update" on public.%I', p_table);
  execute format('create policy "cfs read" on public.%I for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (%s))', p_table, rc);
  execute format('create policy "cfs insert" on public.%I for insert to authenticated with check (tenant_id = (select public.auth_tenant_id()) and (%s))', p_table, wc);
  execute format('create policy "cfs update" on public.%I for update to authenticated using (tenant_id = (select public.auth_tenant_id()) and (%s)) with check (tenant_id = (select public.auth_tenant_id()) and (%s))', p_table, wc, wc);
  execute format('drop trigger if exists %I on public.%I', p_table || '_audit', p_table);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', p_table || '_audit', p_table);
end $$;
revoke all on function public.cfs_wire_multi(text, text[], text[]) from public, anon, authenticated;

-- rewrite the policies that already exist on the cfs_ tables: cfs_ok(tenant_id, 'key') becomes the fast form
do $$
declare p record; q text; w text;
begin
  for p in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' and tablename like 'cfs\_%' and (coalesce(qual, '') ~ 'cfs_ok' or coalesce(with_check, '') ~ 'cfs_ok') loop
    q := regexp_replace(p.qual, '(public\.)?cfs_ok\(tenant_id, ''([^'']+)''(::text)?\)', '(tenant_id = (select public.auth_tenant_id()) and (select public.cfs_can(''\2'')))', 'g');
    w := regexp_replace(p.with_check, '(public\.)?cfs_ok\(tenant_id, ''([^'']+)''(::text)?\)', '(tenant_id = (select public.auth_tenant_id()) and (select public.cfs_can(''\2'')))', 'g');
    if q is not null then execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, q); end if;
    if w is not null then execute format('alter policy %I on public.%I with check (%s)', p.policyname, p.tablename, w); end if;
  end loop;
end $$;

-- F1 + L2: CFS OUT guard
create or replace function public.cfs_out_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j public.cfs_job_orders; miss text[] := '{}';
begin
  if new.cfs_out_date is not null and old.cfs_out_date is null then
    select * into j from public.cfs_job_orders where id = new.job_order_id;
    if new.cfs_in_date is null then miss := array_append(miss, 'CFS IN'); end if;
    if coalesce(new.customs_status, '') <> 'Cleared' then miss := array_append(miss, 'customs cleared'); end if;
    if not (j.doc_boe and j.doc_bl and j.doc_duty and j.doc_do and j.doc_ooc) then miss := array_append(miss, 'delivery documents'); end if;
    if not exists (select 1 from public.cfs_noc n where n.job_order_id = new.job_order_id and (n.lot_id is null or n.lot_id is not distinct from new.lot_id)) then miss := array_append(miss, 'NOC'); end if;
    if array_length(miss, 1) > 0 then
      if public.can('cfs.out.override.use') and coalesce(new.out_override_reason, '') <> '' then
        insert into public.cfs_jo_events (tenant_id, job_order_id, container_id, kind, detail, reason, by_name)
        values (new.tenant_id, new.job_order_id, new.id, 'override', 'CFS OUT override. Missing: ' || array_to_string(miss, ', '), new.out_override_reason, (select name from public.profiles where id = auth.uid()));
      else
        raise exception 'CFS OUT is blocked. Still missing: %.', array_to_string(miss, ', ') using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end $$;
