-- 2452 (Siddharth, 21 Dec, on the call): "Make sure you have Seaway BL option and Express BL option and a draft BL option too."
-- Draft and Seaway were already BL types; this adds Express. The app offers it on Kinetic BLs only. Signing needs no change:
-- every type but Draft takes the signature, and only Surrender takes the surrender stamp. Undo: 2452_undo.sql.
alter table public.bls drop constraint if exists bls_bl_type_check;
alter table public.bls add constraint bls_bl_type_check
  check (bl_type = any (array['Draft', 'Original', 'Surrender', 'Seaway', 'RFS', 'Express']));
