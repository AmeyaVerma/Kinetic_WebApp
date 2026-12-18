-- 1380 (18 Dec): RKS and Kinetic share one set of exchange rates (Siddharth: "if exchange rate is entered in either kinetic or rks,
-- both reflect the same with the same records and documents"). Fedrex is not touched (he did not name it).
--
-- How: each company keeps its own fx_rates row (so every screen, report, warning and invoice calculation that reads fx_rates by company
-- keeps working unchanged), and a trigger keeps the sister company's row identical:
--   * a rate saved or corrected in RKS is written to Kinetic in the same transaction, and the other way round: same date, currency,
--     rate, source, entered by, proof file (the same file, not a copy), proof uploaded by / at, created at;
--   * a correction's history row (fx_rate_changes, old rate + old proof) is written for both companies;
--   * a delete made by a login is made in both (the app has no delete button today; scripts run by the database are not mirrored).
--   * the proof files stay where they were uploaded (<company>/fx/...). A new read rule lets staff of the sister company open them.
-- Merge of what was already entered: a rate one company has and the other lacks is copied across; where both have the same rate for a
-- date and currency, Kinetic's copy takes RKS's proof, source, names and time (Kinetic's 4 copies from 1263 had no proof). Where both
-- have a DIFFERENT rate for the same date and currency, both are kept as they are and listed in public._fx_merge_1380 (kind = 'clash').
-- Rates only: invoices keep the rate stored on them, and no rate value already in use changes.
-- Undo: 1380_undo.sql (uses public._fx_merge_1380, which holds every row made or changed here with its before values).

-- 1. the pair
create or replace function public.fx_sister_tenant(p_tenant uuid)
returns uuid language sql immutable set search_path = public as $$
  select case p_tenant
    when '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid then '346b813c-572d-487a-ba55-e800f04753fd'::uuid  -- RKS -> Kinetic
    when '346b813c-572d-487a-ba55-e800f04753fd'::uuid then '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid  -- Kinetic -> RKS
  end
$$;
grant execute on function public.fx_sister_tenant(uuid) to authenticated;

-- 2. the three BEFORE triggers stand aside for the mirrored row (it is a copy of a row they already checked and stamped)
create or replace function public.guard_fx_rate()
returns trigger language plpgsql security definer set search_path = public as $function$
declare v_me text;
begin
  if coalesce(current_setting('app.fx_mirror', true), '') = 'on' then return new; end if;
  if not public.ff_rules_tenant(new.tenant_id) or auth.uid() is null then return new; end if;
  if coalesce(trim(new.proof_path), '') = '' then
    raise exception 'Attach the proof of the rate (a PDF or an image of the RBI or bank rate).' using errcode = 'check_violation';
  end if;
  if new.rate_inr is null or new.rate_inr <= 0 then raise exception 'The rate must be above 0.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  new.entered_by := coalesce(v_me, new.entered_by);
  new.entered_by_user := auth.uid();
  if tg_op = 'UPDATE' and (old.rate_inr is distinct from new.rate_inr or old.proof_path is distinct from new.proof_path) then
    insert into public.fx_rate_changes (tenant_id, rate_date, currency, old_rate, old_proof_path, old_proof_name, old_entered_by, new_rate, changed_by)
    values (old.tenant_id, old.rate_date, old.currency, old.rate_inr, old.proof_path, old.proof_name, old.entered_by, new.rate_inr, v_me);
  end if;
  return new;
end $function$;

create or replace function public.fx_proof_stamp()
returns trigger language plpgsql security definer set search_path = public as $function$
declare v_me text;
begin
  if coalesce(current_setting('app.fx_mirror', true), '') = 'on' then return new; end if;
  if coalesce(trim(new.proof_path), '') = '' then return new; end if;
  if tg_op = 'UPDATE' and new.proof_path is not distinct from old.proof_path then return new; end if;
  select name into v_me from public.profiles where id = auth.uid();
  new.proof_uploaded_by := coalesce(v_me, new.entered_by);
  new.proof_uploaded_at := now();
  return new;
end $function$;

create or replace function public.fx_entered_by_stamp()
returns trigger language plpgsql security definer set search_path = public as $function$
declare v_me text;
begin
  if coalesce(current_setting('app.fx_mirror', true), '') = 'on' then return new; end if;
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and new.rate_inr is not distinct from old.rate_inr and new.proof_path is not distinct from old.proof_path then
    new.entered_by := old.entered_by; return new;
  end if;
  select nullif(trim(name), '') into v_me from public.profiles where id = auth.uid();
  if v_me is not null then new.entered_by := v_me; end if;
  return new;
end $function$;

-- 3. the mirror
create or replace function public.fx_mirror_sister()
returns trigger language plpgsql security definer set search_path = public as $function$
declare v_s uuid;
begin
  if coalesce(current_setting('app.fx_mirror', true), '') = 'on' then return null; end if;
  v_s := public.fx_sister_tenant(case when tg_op = 'DELETE' then old.tenant_id else new.tenant_id end);
  if v_s is null then return null; end if;
  perform set_config('app.fx_mirror', 'on', true);

  if tg_op = 'DELETE' then
    if auth.uid() is not null then
      delete from public.fx_rates where tenant_id = v_s and rate_date = old.rate_date and currency = old.currency;
    end if;
  else
    if tg_op = 'UPDATE' and (old.rate_date, old.currency) is distinct from (new.rate_date, new.currency) then
      -- the key itself moved: move the sister's row with it (unless the sister already has the new key, then the upsert below updates that one)
      update public.fx_rates set rate_date = new.rate_date, currency = new.currency
       where tenant_id = v_s and rate_date = old.rate_date and currency = old.currency
         and not exists (select 1 from public.fx_rates x where x.tenant_id = v_s and x.rate_date = new.rate_date and x.currency = new.currency);
    end if;
    insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr, entered_by, entered_by_user, created_at, source,
                                 proof_path, proof_name, proof_uploaded_by, proof_uploaded_at)
    values (v_s, new.rate_date, new.currency, new.rate_inr, new.entered_by, new.entered_by_user, new.created_at, new.source,
            new.proof_path, new.proof_name, new.proof_uploaded_by, new.proof_uploaded_at)
    on conflict (tenant_id, rate_date, currency) do update set
      rate_inr = excluded.rate_inr, entered_by = excluded.entered_by, entered_by_user = excluded.entered_by_user,
      source = excluded.source, proof_path = excluded.proof_path, proof_name = excluded.proof_name,
      proof_uploaded_by = excluded.proof_uploaded_by, proof_uploaded_at = excluded.proof_uploaded_at;
    -- the correction history: the row guard_fx_rate wrote for this company just now, written for the sister too
    if tg_op = 'UPDATE' then
      insert into public.fx_rate_changes (tenant_id, rate_date, currency, old_rate, old_proof_path, old_proof_name, old_entered_by, new_rate, changed_by, changed_at)
      select v_s, c.rate_date, c.currency, c.old_rate, c.old_proof_path, c.old_proof_name, c.old_entered_by, c.new_rate, c.changed_by, c.changed_at
        from public.fx_rate_changes c
       where c.tenant_id = new.tenant_id and c.rate_date = new.rate_date and c.currency = new.currency and c.changed_at = now()
         and not exists (select 1 from public.fx_rate_changes d where d.tenant_id = v_s and d.rate_date = c.rate_date and d.currency = c.currency
                                                                  and d.changed_at = c.changed_at and d.new_rate is not distinct from c.new_rate);
    end if;
  end if;

  perform set_config('app.fx_mirror', '', true);
  return null;
end $function$;

drop trigger if exists zz_fx_mirror_sister on public.fx_rates;
create trigger zz_fx_mirror_sister after insert or update or delete on public.fx_rates
  for each row execute function public.fx_mirror_sister();

-- 4. proofs: staff of the sister company can open them (same rules as their own: staff, freight-forwarding read)
drop policy if exists "fx proof files read sister company" on storage.objects;
create policy "fx proof files read sister company" on storage.objects for select to authenticated using (
  bucket_id = 'ff-doc-files'
  and (storage.foldername(name))[2] = 'fx'
  and (storage.foldername(name))[1] = public.fx_sister_tenant((select public.auth_tenant_id()))::text
  and (select public.can_read_ff())
);

-- 5. merge what is already there (runs once; the record table says it ran)
do $m$
declare
  v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
  v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd';
begin
  if to_regclass('public._fx_merge_1380') is not null then
    raise notice '1380: merge already ran; nothing done.';
    return;
  end if;
  create table public._fx_merge_1380 (kind text not null, tbl text not null, row_id uuid, other_id uuid, before jsonb, rate_date date,
                                      currency text, rks_rate numeric, kinetic_rate numeric, at timestamptz not null default now());
  revoke all on public._fx_merge_1380 from anon, authenticated;
  perform set_config('app.fx_mirror', 'on', true);  -- the merge writes rows directly; no trigger re-stamps or mirrors them

  -- a) clashes: both have the date + currency with different rates -> both kept, listed
  insert into public._fx_merge_1380 (kind, tbl, row_id, other_id, rate_date, currency, rks_rate, kinetic_rate)
  select 'clash', 'fx_rates', r.id, k.id, r.rate_date, r.currency, r.rate_inr, k.rate_inr
    from public.fx_rates r join public.fx_rates k on k.tenant_id = v_k and k.rate_date = r.rate_date and k.currency = r.currency
   where r.tenant_id = v_r and r.rate_inr <> k.rate_inr;

  -- b) same rate both sides: Kinetic's copy takes RKS's record (proof, source, names, time); before values kept
  insert into public._fx_merge_1380 (kind, tbl, row_id, other_id, before, rate_date, currency, rks_rate, kinetic_rate)
  select 'aligned', 'fx_rates', k.id, r.id, to_jsonb(k), k.rate_date, k.currency, r.rate_inr, k.rate_inr
    from public.fx_rates r join public.fx_rates k on k.tenant_id = v_k and k.rate_date = r.rate_date and k.currency = r.currency
   where r.tenant_id = v_r and r.rate_inr = k.rate_inr
     and (k.proof_path, k.proof_name, k.source, k.entered_by, k.entered_by_user, k.proof_uploaded_by, k.proof_uploaded_at, k.created_at)
         is distinct from (r.proof_path, r.proof_name, r.source, r.entered_by, r.entered_by_user, r.proof_uploaded_by, r.proof_uploaded_at, r.created_at);
  update public.fx_rates k set proof_path = r.proof_path, proof_name = r.proof_name, source = r.source, entered_by = r.entered_by,
         entered_by_user = r.entered_by_user, proof_uploaded_by = r.proof_uploaded_by, proof_uploaded_at = r.proof_uploaded_at, created_at = r.created_at
    from public.fx_rates r, public._fx_merge_1380 m
   where m.kind = 'aligned' and m.row_id = k.id and m.other_id = r.id;

  -- c) one side only -> copied to the other
  with ins as (
    insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr, entered_by, entered_by_user, created_at, source,
                                 proof_path, proof_name, proof_uploaded_by, proof_uploaded_at)
    select public.fx_sister_tenant(f.tenant_id), f.rate_date, f.currency, f.rate_inr, f.entered_by, f.entered_by_user, f.created_at, f.source,
           f.proof_path, f.proof_name, f.proof_uploaded_by, f.proof_uploaded_at
      from public.fx_rates f
     where f.tenant_id in (v_r, v_k)
       and not exists (select 1 from public.fx_rates x where x.tenant_id = public.fx_sister_tenant(f.tenant_id)
                                                           and x.rate_date = f.rate_date and x.currency = f.currency)
    returning id, tenant_id, rate_date, currency, rate_inr)
  insert into public._fx_merge_1380 (kind, tbl, row_id, rate_date, currency, rks_rate, kinetic_rate)
  select 'copied', 'fx_rates', i.id, i.rate_date, i.currency,
         case when i.tenant_id = v_k then i.rate_inr end, case when i.tenant_id = v_r then i.rate_inr end
    from ins i;

  -- d) correction history: each side's rows copied to the other where missing
  with ins as (
    insert into public.fx_rate_changes (tenant_id, rate_date, currency, old_rate, old_proof_path, old_proof_name, old_entered_by, new_rate, changed_by, changed_at)
    select public.fx_sister_tenant(c.tenant_id), c.rate_date, c.currency, c.old_rate, c.old_proof_path, c.old_proof_name, c.old_entered_by, c.new_rate, c.changed_by, c.changed_at
      from public.fx_rate_changes c
     where c.tenant_id in (v_r, v_k)
       and not exists (select 1 from public.fx_rate_changes d where d.tenant_id = public.fx_sister_tenant(c.tenant_id)
                         and d.rate_date = c.rate_date and d.currency = c.currency and d.changed_at = c.changed_at
                         and d.new_rate is not distinct from c.new_rate)
    returning id, rate_date, currency)
  insert into public._fx_merge_1380 (kind, tbl, row_id, rate_date, currency) select 'copied', 'fx_rate_changes', id, rate_date, currency from ins;

  perform set_config('app.fx_mirror', '', true);
end $m$;
