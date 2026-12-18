-- 1303 undo: puts the two test yards back, restores the 19 depot rows as they were, and points every moved link back at its old depot.
begin;
do $$
declare r record;
begin
  if to_regclass('public._fix_1303') is null then raise exception '_fix_1303 is missing: nothing to undo'; end if;
  perform set_config('app.master_change_apply', '1', true);

  -- 1. deleted test yards come back first (links may point at them again)
  insert into public.empty_depots select (jsonb_populate_record(null::public.empty_depots, f.old_row)).* from public._fix_1303 f
   where f.kind = 'deleted' and not exists (select 1 from public.empty_depots d where d.id = f.row_id);

  -- 2. moved links back
  for r in select distinct tbl, col from public._fix_1303 where kind = 'ref' loop
    if r.tbl = 'bookings' and r.col = 'empty_yard_id' then
      update public.bookings t set empty_yard_id = f.old_value from public._fix_1303 f where f.kind = 'ref' and f.tbl = 'bookings' and f.col = 'empty_yard_id' and f.row_id = t.id;
    elsif r.tbl = 'empty_depot_branches' then
      update public.empty_depot_branches t set depot_id = f.old_value::uuid, is_primary = coalesce((f.old_row ->> 'is_primary')::boolean, t.is_primary)
        from public._fix_1303 f where f.kind = 'ref' and f.tbl = 'empty_depot_branches' and f.row_id = t.id;
    else
      execute format('update public.%I t set %I = f.old_value::uuid from public._fix_1303 f where f.kind = ''ref'' and f.tbl = %L and f.col = %L and f.row_id = t.id',
                     r.tbl, r.col, r.tbl, r.col);
    end if;
  end loop;

  -- 3. depot rows as they were (merged_into, status, review status and note, filled fields)
  update public.empty_depots t set
         name = o.name, code = o.code, city = o.city, country = o.country, address_line1 = o.address_line1, address_line2 = o.address_line2,
         pin_code = o.pin_code, state = o.state, attn_name = o.attn_name, email = o.email, phone = o.phone,
         default_instructions = o.default_instructions, status = o.status, review_status = o.review_status, review_note = o.review_note,
         source_ref = o.source_ref, sales_person = o.sales_person, pan = o.pan, merged_into = o.merged_into
    from public._fix_1303 f, jsonb_populate_record(null::public.empty_depots, f.old_row) o
   where f.kind = 'depot' and f.row_id = t.id;
end $$;
drop table public._fix_1303;
commit;
