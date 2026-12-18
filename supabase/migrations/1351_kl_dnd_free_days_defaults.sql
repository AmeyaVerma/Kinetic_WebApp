-- 1351  Kinetic Line: D&D free days follow the booking defaults, and slabs start when the free days end (audit row 017,
-- K-F68 and K-F69, assumed yes on 17 Dec; Ameya can change both on the Tariffs tab and in Settings > NVOCC rules).
--   * Tariff free days: Export (origin) 5, Import (destination) 14, for standard and special boxes alike.
--     A booking's own free days, a CRO or a customer agreement still come first, as before (1005).
--   * Import slabs count from the end of the box's free days, so the first chargeable day is billed at the
--     1st week rate (setting import_slabs_from = customer_free_days). Approved waivers still never restart the slabs.
-- Data only, Kinetic tenant only. Slab rates are not touched (Ameya sends the tariff rates on 18 Dec).
-- Bills already raised keep their amounts (dnd_billing stores the amount). Undo: 1351_undo.sql.

update public.dnd_tariffs
   set free_days = case direction when 'Export' then 5 else 14 end
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
   and free_days is distinct from (case direction when 'Export' then 5 else 14 end);

update public.kl_settings
   set value = '"customer_free_days"'::jsonb,
       note = 'Row 017 (17 Dec, assumed yes): import slabs count from the end of the box''s free days, so billing starts at the 1st week rate',
       pending_decision = true,
       updated_by = 'migration 1351',
       updated_at = now()
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and key = 'import_slabs_from';
