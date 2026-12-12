-- 0796 (#36): Admin workbook library, functions. Run after 0795. Both run as the caller, so the Admin-only RLS of 0795 applies.
--   admin_workbook_search(q)            search every row of every workbook and sheet of this company (text in any cell), newest workbook first.
--   admin_workbook_drop_column(sheet,i) delete one column (0-based) from a sheet's header and from every row in one step.

create or replace function public.admin_workbook_search(p_q text, p_limit int default 200)
 returns table (workbook_id uuid, workbook text, folder text, sheet_id uuid, sheet text, row_id uuid, pos double precision, cells jsonb)
 language sql stable security invoker set search_path to 'public' as $$
  select w.id, w.name, w.folder, s.id, s.name, r.id, r.pos, r.cells
    from public.admin_workbook_rows r
    join public.admin_workbook_sheets s on s.id = r.sheet_id
    join public.admin_workbooks w on w.id = r.workbook_id
   where public.is_admin() and w.tenant_id = public.auth_tenant_id()
     and length(btrim(coalesce(p_q, ''))) >= 2
     and r.cells::text ilike '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
   order by w.updated_at desc, s.position, r.pos
   limit least(greatest(coalesce(p_limit, 200), 1), 500)
$$;
revoke all on function public.admin_workbook_search(text, int) from public, anon;
grant execute on function public.admin_workbook_search(text, int) to authenticated;

create or replace function public.admin_workbook_drop_column(p_sheet uuid, p_index int)
 returns void language plpgsql security invoker set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can change a workbook.' using errcode = 'insufficient_privilege'; end if;
  if p_index is null or p_index < 0 then raise exception 'Pick a column.' using errcode = 'invalid_parameter_value'; end if;
  update public.admin_workbook_sheets set columns = columns - p_index where id = p_sheet and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That sheet does not exist.' using errcode = 'no_data_found'; end if;
  update public.admin_workbook_rows set cells = cells - p_index where sheet_id = p_sheet and jsonb_array_length(cells) > p_index;
  update public.admin_workbooks w set updated_at = now(), updated_by = auth.uid() from public.admin_workbook_sheets s where s.id = p_sheet and w.id = s.workbook_id;
end $$;
revoke all on function public.admin_workbook_drop_column(uuid, int) from public, anon;
grant execute on function public.admin_workbook_drop_column(uuid, int) to authenticated;
