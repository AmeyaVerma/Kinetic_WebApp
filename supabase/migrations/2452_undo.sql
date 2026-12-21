-- Undo 2452. Stops if any BL is already Express: change those BLs to another type first.
do $$ begin
  if exists (select 1 from public.bls where bl_type = 'Express') then
    raise exception 'Some BLs are Express. Change their type first.';
  end if;
end $$;
alter table public.bls drop constraint if exists bls_bl_type_check;
alter table public.bls add constraint bls_bl_type_check
  check (bl_type = any (array['Draft', 'Original', 'Surrender', 'Seaway', 'RFS']));
