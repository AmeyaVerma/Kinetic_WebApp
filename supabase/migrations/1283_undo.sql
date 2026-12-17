-- 1283 undo: puts back every value 1283_rks_merge_duplicate_parties.sql changed, from public._fix_1283, then drops it.
begin;
do $$
declare r record; c record;
begin
  if to_regclass('public._fix_1283') is null then raise exception '_fix_1283 is missing: nothing to undo'; end if;
  perform set_config('app.identity_apply', '1', true);
  perform set_config('app.invoice_change_apply', '1', true);

  -- reference columns, one column at a time, with the column's own type
  for c in select distinct f.tbl, f.col, format_type(a.atttypid, a.atttypmod) as typ
             from public._fix_1283 f join pg_attribute a on a.attrelid = ('public.' || f.tbl)::regclass and a.attname = f.col
            where f.kind = 'ref' order by f.tbl, f.col loop
    execute format('update public.%I t set %I = cast(f.old_value as %s) from public._fix_1283 f where f.kind = ''ref'' and f.tbl = %L and f.col = %L and f.row_id = t.id',
                   c.tbl, c.col, c.typ, c.tbl, c.col);
  end loop;
  -- ff_shipments.customer_id follows booking_party_id by trigger, so set the recorded value again last
  update public.ff_shipments s set customer_id = f.old_value
    from public._fix_1283 f where f.kind = 'ref' and f.tbl = 'ff_shipments' and f.col = 'customer_id' and f.row_id = s.id;

  -- both parties of every pair: the columns 1283 changed
  for r in select row_id, old_row from public._fix_1283 where kind = 'party' loop
    update public.parties p set
      aliases = o.aliases, roles = o.roles, address_line = o.address_line, address_raw = o.address_raw, city = o.city,
      state = o.state, postal_code = o.postal_code, email = o.email, phone = o.phone,
      merged_into = o.merged_into, status = o.status, remarks = o.remarks, updated_at = now()
    from jsonb_populate_record(null::public.parties, r.old_row) o
    where p.id = r.row_id;
  end loop;
end $$;
drop table public._fix_1283;
commit;
